"""Standardize the archive layout and move legacy recordings into Twitch folders.

Run with the archive path to preview, then add --apply to make the moves.
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass
from pathlib import Path
from tempfile import NamedTemporaryFile

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from utilities.scan_archive import ArchiveEntry, archive_root_path, build_streams, scan_archive, unbracket_directory

TWITCH = "Twitch"
STAGING = ".twitch-migration-in-progress"


@dataclass(frozen=True)
class TwitchMigration:
    day: Path
    pending: tuple[str, ...]
    staged: tuple[str, ...]


def plan_migration(
    root: Path, archive: ArchiveEntry, confirmed_twitch: frozenset[int] = frozenset(),
) -> tuple[list[TwitchMigration], list[str]]:
    streams = build_streams(archive)
    unknown = confirmed_twitch - {stream.number for stream in streams}
    if unknown:
        raise ValueError(f"unknown stream numbers: {sorted(unknown)}")
    first_platform = min(
        (stream.number for stream in streams
         if any(entry.role == "platform" for entry in stream.entry.children)),
        default=None,
    )
    moves = []
    skipped = []
    for stream in streams:
        entries = stream.entry.children
        day = root / stream.entry.path
        stage = next((entry for entry in entries if entry.name == STAGING), None)
        platforms = [entry for entry in entries if entry.role == "platform"]
        after_cutoff = first_platform is not None and stream.number >= first_platform
        if platforms or (after_cutoff and stream.number not in confirmed_twitch and stage is None):
            if stage is not None:
                raise ValueError(f"{day}: staging folder and platform folder both exist")
            if any(entry.role not in {"platform", "stream_metadata"} and not empty_chat(entry) for entry in entries):
                skipped.append(stream.entry.path)
            continue
        if stage is not None and stage.kind != "directory":
            raise ValueError(f"{day}: reserved staging path is occupied")

        pending = tuple(entry.name for entry in entries if entry is not stage and entry.role != "stream_metadata")
        staged = tuple(entry.name for entry in stage.children) if stage is not None else ()
        if set(pending) & set(staged):
            raise ValueError(f"{day}: a staged entry has a duplicate in the stream folder")
        if pending or stage is not None:
            moves.append(TwitchMigration(day, pending, staged))
    return moves, skipped


def migrate(move: TwitchMigration) -> None:
    stage = move.day / STAGING
    target = move.day / TWITCH
    if target.exists() or target.is_symlink():
        raise FileExistsError(str(target))
    if not stage.exists():
        stage.mkdir()
    for name in move.pending:
        destination = stage / name
        if destination.exists() or destination.is_symlink():
            raise FileExistsError(str(destination))
        (move.day / name).rename(destination)
    if {entry.name for entry in stage.iterdir()} != set(move.pending + move.staged):
        raise ValueError(f"{stage}: contents changed during migration")
    if target.exists() or target.is_symlink():
        raise FileExistsError(str(target))
    stage.rename(target)


def plan_top_level(root: Path, archive: ArchiveEntry):
    entries = {entry.name: entry for entry in archive.children}
    streams = entries.get("Streams")
    if streams and streams.kind != "directory":
        raise ValueError("Streams already exists and is not a directory")
    moves = [
        (root / entry.name, root / "Streams" / entry.name)
        for entry in archive.children if entry.role == "stream_day"
    ]
    for old, new in (("[ Karaoke ]", "Karaoke"), ("[ Live Recordings ]", "Live Recordings")):
        if old in entries:
            if entries[old].kind != "directory":
                raise ValueError(f"{old} is not a directory")
            moves.append((root / old, root / new))
    for _, destination in moves:
        if destination.exists() or destination.is_symlink():
            raise FileExistsError(str(destination))

    removals = []
    for name, allowed in (("[ Remote Smoke ]", {"chat-smoke.live_chat.json"}), ("[", set())):
        entry = entries.get(name)
        if entry is None:
            continue
        if entry.kind != "directory" or any(
            child.name not in allowed or child.kind != "file" for child in entry.children
        ):
            raise ValueError(f"Unexpected contents in {name}")
        removals.extend(root / child.path for child in entry.children)
        removals.append(root / name)
    return moves, removals



def empty_chat(entry: ArchiveEntry) -> bool:
    return entry.kind == "directory" and entry.role == "chat" and not entry.children


def plan_folder_cleanup(root: Path, archive: ArchiveEntry):
    renames = []
    empty_chats = []
    sidecars = []

    def visit(entry):
        if entry.role == "recording_metadata" and entry.size_bytes and entry.path.startswith("Streams/"):
            sidecars.append(root / entry.path)
        names = set()
        has_platform = entry.role == "stream_day" and any(child.role == "platform" for child in entry.children)
        for child in entry.children:
            if has_platform and empty_chat(child):
                empty_chats.append(root / child.path)
                continue
            visit(child)
            name = child.name
            if child.kind == "directory" and name != "[":
                name = unbracket_directory(name)
                if not name or name in {".", ".."}:
                    raise ValueError(f"Invalid normalized folder name: {child.path}")
                if name != child.name:
                    source = root / child.path
                    renames.append((source, source.with_name(name)))
            key = name.casefold() if sys.platform == "win32" else name
            if key in names:
                raise ValueError(f"Conflicting normalized name in {entry.path}: {name}")
            names.add(key)
    visit(archive)
    return renames, empty_chats, sidecars


def normalize_sidecar(path: Path, apply: bool) -> bool:
    original = path.read_bytes()
    record = json.loads(original)
    if record.get("schema_version") != 1 or not isinstance(record.get("sources"), list):
        return False
    for source in record["sources"]:
        for field in ("chat", "annotations_from"):
            if value := source.get(field):
                *directories, filename = value.split("/")
                source[field] = "/".join([*(unbracket_directory(name) for name in directories), filename])
    updated = (json.dumps(record, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    if updated == original:
        return False
    if apply:
        with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
            temporary = Path(temp.name)
            try:
                temp.write(updated)
                temp.close()
                temporary.replace(path)
            finally:
                temporary.unlink(missing_ok=True)
    return True



def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("root", help="archive root directory")
    parser.add_argument("--apply", action="store_true", help="execute the planned moves")
    parser.add_argument(
        "--twitch-stream", type=int, action="append", default=[],
        help="confirm an unclassified stream number as Twitch (repeatable)",
    )
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="backslashreplace")
    try:
        root = archive_root_path(args.root)
        archive = scan_archive(root)
        moves, skipped = plan_migration(root, archive, frozenset(args.twitch_stream))
        top_moves, removals = plan_top_level(root, archive)
        plan_folder_cleanup(root, archive)
        for path in skipped:
            print(f"Review separately: {path} has content outside a platform folder")
        # Work backwards so a partially completed run preserves the cutoff.
        for move in reversed(moves) if args.apply else moves:
            print(f"{move.day.name} / {TWITCH} ({len(move.pending + move.staged)} entries)")
            if args.apply:
                migrate(move)
        for source, destination in top_moves:
            print(f"Move {source.relative_to(root)} to {destination.relative_to(root)}")
            if args.apply:
                destination.parent.mkdir(exist_ok=True)
                source.rename(destination)
        for path in removals:
            print(f"Remove {path.relative_to(root)}")
            if args.apply:
                if path.is_dir():
                    path.rmdir()
                else:
                    path.unlink()
        print(f"Top-level moves: {len(top_moves)}; removals: {len(removals)}.")
        if args.apply:
            archive = scan_archive(root)
        renames, empty_chats, sidecars = plan_folder_cleanup(root, archive)
        updated_sidecars = sum(normalize_sidecar(path, args.apply) for path in sidecars)
        if args.apply:
            for path in empty_chats:
                path.rmdir()
            for source, destination in renames:
                if destination.exists() or destination.is_symlink():
                    raise FileExistsError(str(destination))
                source.rename(destination)
        print(f"Bracketed folder renames: {len(renames)}; empty stray chats: {len(empty_chats)}; sidecar updates: {updated_sidecars}.")
    except (OSError, ValueError) as exc:
        parser.exit(1, f"{parser.prog}: {exc}\n")
    action = "Migrated" if args.apply else "Would migrate"
    print(f"{action} {len(moves)} stream folders. {len(skipped)} flagged for review.")


if __name__ == "__main__":
    main()
