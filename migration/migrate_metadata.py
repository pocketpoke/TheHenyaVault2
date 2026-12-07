"""Export Henya Vault SQLite metadata alongside matching archive media."""

from __future__ import annotations

import argparse
from collections import defaultdict
from contextlib import closing
import json
import os
import re
from pathlib import Path, PurePosixPath
import sqlite3
import sys
from tempfile import NamedTemporaryFile

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from utilities.scan_archive import archive_root_path, build_streams, scan_archive, unbracket_directory


SNAPSHOTS = Path(__file__).resolve().parents[1] / "snapshots"


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def discord_emojis(db):
    names = defaultdict(set)
    for (labels,) in db.execute("SELECT labels FROM vod_tags WHERE labels LIKE '%<:%' OR labels LIKE '%<a:%'"):
        for label in json.loads(labels):
            for name, identifier in re.findall(r"<a?:([A-Za-z0-9_]{2,32}):(\d{17,20})>", label):
                names[name].add(identifier)
    return {name: sorted(ids) for name, ids in sorted(names.items())}


def backfill(root, database, apply):
    """Add legacy durations and shared emotes without replacing edited metadata."""
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("BEGIN")
        durations = dict(db.execute("SELECT id, duration_seconds FROM vods WHERE duration_seconds > 0"))
        emojis = discord_emojis(db)
    files = {}
    streams = root / "Streams"
    for file in sorted(streams.glob("*/Twitch/**/recording.json")):
        if file.is_symlink() or not file.resolve().is_relative_to(streams.resolve()):
            raise ValueError(f"Sidecar outside the archive: {file}")
        sidecar = json.loads(file.read_bytes())
        changed = False
        for source in sidecar["sources"]:
            duration = durations.get(source["vod_id"])
            if duration and source.get("duration_seconds") is None:
                source["duration_seconds"] = duration
                changed = True
        if changed:
            files[file] = json_bytes(sidecar)
    index = streams / "discord-emojis.json"
    if index.is_symlink():
        raise ValueError(f"Emote sidecar is a symlink: {index}")
    if not index.exists():
        files[index] = json_bytes(emojis)
    if apply:
        for file, data in files.items():
            with NamedTemporaryFile(dir=file.parent, delete=False) as temporary:
                temporary.write(data)
            pending = Path(temporary.name)
            try:
                os.replace(pending, file)
            finally:
                pending.unlink(missing_ok=True)
    return len(files)


def plan_export(root, database, thumbnails):
    streams = build_streams(scan_archive(root))
    parts = {}
    for stream in streams:
        for platform, recordings in stream.parts_by_platform.items():
            for part in recordings:
                for entry in part.entry.children:
                    if entry.role == "video":
                        parts[entry.path] = (stream.number, platform, part.number)

    def candidate_paths(raw):
        day, _, rest = raw.partition("/")
        legacy = f"{day}/[ Twitch ]/{rest}"
        paths = (raw, legacy, f"Streams/{raw}", f"Streams/{legacy}")
        for path in paths:
            yield path
            *directories, filename = path.split("/")
            yield "/".join([*(unbracket_directory(item) for item in directories), filename])

    def resolve(raw, candidates):
        if not raw:
            return None
        matches = {path for path in candidate_paths(raw) if path in candidates}
        if len(matches) > 1:
            raise ValueError(f"Ambiguous media path: {raw}")
        return next(iter(matches), None)

    def chat_path(raw):
        if not raw:
            return None
        for path in candidate_paths(raw):
            relative = PurePosixPath(path)
            if not relative.is_absolute() and ".." not in relative.parts and (root / path).is_file():
                return Path(path)
        missing_chat.add(raw)
        return None

    def relative(path, directory):
        return Path(os.path.relpath(path, directory)).as_posix() if path else None

    files = {}
    sources = defaultdict(list)
    missing_vods = []
    missing_chat = set()
    missing_thumbnails = set()
    tags = defaultdict(list)
    categories = defaultdict(list)
    twitch_sidecars = {}
    thumbnail_paths = defaultdict(dict)
    private_streams = set()
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        with db:
            db.execute("BEGIN")
            files[Path("Streams/discord-emojis.json")] = json_bytes(discord_emojis(db))
            for row in db.execute("SELECT vod_id, t, labels FROM vod_tags ORDER BY vod_id, t, id"):
                tags[row["vod_id"]].append({"t": row["t"], "labels": json.loads(row["labels"])})
            for row in db.execute("SELECT vod_id, game_name, sort_order FROM vod_games ORDER BY vod_id, sort_order, game_name"):
                categories[row["vod_id"]].append({"name": row["game_name"], "sort_order": row["sort_order"]})
            assets = {
                (row["vod_id"], row["slot_key"]): row["thumbnail_url"]
                for row in db.execute("SELECT vod_id, slot_key, thumbnail_url FROM vod_ingest_assets WHERE asset_kind='thumbnail'")
            }
            for row in db.execute("SELECT * FROM vods ORDER BY id"):
                video = resolve(row["file_path"], parts)
                if not video or parts[video][1] != "twitch":
                    missing_vods.append(row["id"])
                    continue
                path = Path(video)
                if row["hidden"]:
                    private_streams.add(parts[video][0])
                twitch_sidecars[row["id"]] = path.parent / "recording.json"
                sources[path.parent].append({
                    "vod_id": row["id"],
                    "video": path.name,
                    "chat": relative(chat_path(row["chat_path"]), path.parent),
                    "source_url": row["twitch_url"],
                    "title": row["title"],
                    "duration_seconds": row["duration_seconds"] if row["duration_seconds"] and row["duration_seconds"] > 0 else None,
                    "tags_offset_seconds": row["twitch_tags_offset_seconds"],
                    "chat_offset_seconds": row["twitch_chat_offset_seconds"],
                    "tags": tags[row["id"]],
                    "categories": categories[row["id"]],
                    "thumbnail": row["thumbnail"],
                })
            for row in db.execute("SELECT * FROM vod_youtube_videos ORDER BY vod_id, row_index"):
                video = resolve(row["video_path"], parts)
                owner = twitch_sidecars.get(row["vod_id"])
                if not video or parts[video][1] != "youtube" or owner is None:
                    raise ValueError(f"Unmatched YouTube row {row['vod_id']}/{row['row_index']}")
                path = Path(video)
                url = assets.get((row["vod_id"], f"youtube-{row['row_index'] + 1}"))
                sources[path.parent].append({
                    "vod_id": row["vod_id"],
                    "row_index": row["row_index"],
                    "video": path.name,
                    "chat": relative(chat_path(row["chat_path"]), path.parent),
                    "source_url": row["source_url"],
                    "title": row["source_title"],
                    "tags_offset_seconds": row["tags_offset_seconds"],
                    "chat_offset_seconds": row["chat_offset_seconds"],
                    "annotations_from": relative(owner, path.parent),
                    "thumbnail": url,
                })

    for stream in streams:
        files[Path(stream.entry.path) / "stream.json"] = json_bytes({
            "schema_version": 1, "number": stream.number, "date": stream.date,
            **({"private": True} if stream.number in private_streams else {}),
        })
    for directory, recordings in sources.items():
        keys = {parts[(directory / source["video"]).as_posix()] for source in recordings}
        if len(keys) != 1:
            raise ValueError(f"Conflicting recording placement in {directory}")
        number, platform, part = keys.pop()
        for source in recordings:
            url = source["thumbnail"]
            if not url:
                continue
            prefix = "/data/thumbnails/"
            name = url.removeprefix(prefix)
            if not url.startswith(prefix) or Path(name).name != name or name in {"", ".", ".."}:
                raise ValueError(f"Unsupported thumbnail path: {url}")
            original = thumbnails / name
            if not original.is_file():
                source["thumbnail"] = None
                missing_thumbnails.add(name)
                continue
            names = thumbnail_paths[directory]
            if name not in names:
                filename = f"thumbnail-{name}" if len(recordings) > 1 else f"thumbnail{original.suffix.lower()}"
                names[name] = filename
                files[directory / filename] = original.read_bytes()
            source["thumbnail"] = names[name]
        files[directory / "recording.json"] = json_bytes({
            "schema_version": 1, "stream_number": number, "platform": platform,
            "part": part, "sources": recordings,
        })
    return files, missing_vods, missing_chat, missing_thumbnails


def export(root, files, apply):
    changed = []
    for relative_path, content in files.items():
        path = root / relative_path
        if path.is_symlink() or (path.exists() and path.read_bytes() != content):
            raise FileExistsError(f"Conflicting output: {relative_path}")
        if not path.exists():
            changed.append((path, content))
    if apply:
        for path, content in changed:
            with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
                temporary = Path(temp.name)
                try:
                    temp.write(content)
                    temp.close()
                    # Hard linking publishes the complete file without replacing a concurrent writer.
                    os.link(temporary, path)
                finally:
                    temporary.unlink(missing_ok=True)
    return len(changed)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", help="archive root")
    parser.add_argument("--database", type=Path, default=SNAPSHOTS / "users.db")
    parser.add_argument("--thumbnails", type=Path, default=SNAPSHOTS / "thumbnails")
    parser.add_argument("--apply", action="store_true", help="write the planned files")
    parser.add_argument("--backfill", action="store_true", help="add durations and shared emotes to existing sidecars")
    args = parser.parse_args()
    try:
        root = archive_root_path(args.root)
        if args.backfill:
            count = backfill(root, args.database, args.apply)
            print(f"{'Updated' if args.apply else 'Would update'} {count} sidecars.")
            return
        if not args.thumbnails.is_dir():
            raise NotADirectoryError(args.thumbnails)
        files, missing_vods, missing_chat, missing_thumbnails = plan_export(root, args.database, args.thumbnails)
        created = export(root, files, args.apply)
    except (OSError, ValueError, sqlite3.Error) as exc:
        parser.exit(1, f"{parser.prog}: {exc}\n")
    print(f"{'Wrote' if args.apply else 'Would write'} {created} files; {len(files)-created} already match.")
    print(f"Unmatched VOD IDs: {', '.join(missing_vods) or 'none'}")
    print(f"Missing referenced chat files: {len(missing_chat)}; missing referenced thumbnail files: {len(missing_thumbnails)}.")


if __name__ == "__main__":
    main()
