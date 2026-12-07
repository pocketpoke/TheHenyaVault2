"""Scan a Henya VOD archive into a tree of ArchiveEntry objects.

Import scan_archive from utilities.scan_archive, or run:
    python -m utilities.scan_archive /srv/media/archive > archive.json
    python -m utilities.scan_archive --streams /srv/media/archive > streams.json
"""

from __future__ import annotations

import argparse
import json
import os
import re
import stat
import sys
from dataclasses import asdict, dataclass
from datetime import date
from pathlib import Path

DAY = re.compile(r"(\d+)\s*-\s*([\d-]+)")
PART = re.compile(r"(\d+)")
RECORDING = re.compile(r"(\d{4}-\d{2}-\d{2}) - \d{4}-\d{2}-\d{2}-(\d+)")
DIRECTORY_ROLES = {
    "karaoke": "karaoke",
    "live recordings": "live_recordings",
    "chat": "chat",
    "original audio": "original_audio",
    "muted sections": "muted_sections",
    "live": "live",
    "twitch": "platform",
    "youtube": "platform",
}
MEDIA_ROLES = {
    ".mp4": "video", ".webm": "video", ".mkv": "video", ".ts": "video",
    ".m4a": "audio", ".jpg": "image",
}


@dataclass(frozen=True)
class ArchiveEntry:
    """One filesystem entry. Paths are relative to the archive root."""

    name: str
    path: str
    kind: str
    role: str
    children: tuple[ArchiveEntry, ...] = ()
    size_bytes: int | None = None
    link_target: str | None = None
    date: str | None = None
    number: int | None = None
    recording_id: str | None = None
    platform: str | None = None



@dataclass(frozen=True)
class StreamPart:
    """A numbered part or the single unnumbered video at this level."""

    number: int | None
    entry: ArchiveEntry


@dataclass(frozen=True)
class Stream:
    """One archive event with its complete date-folder inventory."""

    number: int
    date: str | None
    entry: ArchiveEntry
    parts_by_platform: dict[str | None, tuple[StreamPart, ...]]


def _archive_date(value: str) -> str | None:
    fields = value.split("-")
    try:
        if len(fields) == 3 and all(len(field) == 2 for field in fields):
            month, day, year = map(int, fields)
            return date(2000 + year, month, day).isoformat()
        return date.fromisoformat(value).isoformat()
    except ValueError:
        return None


def unbracket_directory(name: str) -> str:
    """Remove square brackets and their internal padding from a directory name."""
    return re.sub(r"\[([^\[\]]*)\]", lambda match: match[1].strip(), name).replace("[", "").replace("]", "").strip()


def _directory_metadata(name: str, parent_role: str) -> dict:
    normalized = unbracket_directory(name)
    label = normalized.casefold()
    if parent_role == "root":
        top_level_roles = {"streams": "streams", "karaoke": "karaoke", "live recordings": "live_recordings"}
        if name.casefold() in top_level_roles:
            return {"role": top_level_roles[name.casefold()]}
    if label in DIRECTORY_ROLES:
        role = DIRECTORY_ROLES[label]
        return {"role": role, **({"platform": label} if role == "platform" else {})}
    if parent_role in {"root", "streams"} and (match := DAY.fullmatch(normalized)):
        return {"role": "stream_day", "number": int(match[1]), "date": _archive_date(match[2])}
    if parent_role == "live_recordings" and (match := RECORDING.fullmatch(name)):
        return {"role": "recording", "date": _archive_date(match[1]), "recording_id": match[2]}
    if parent_role == "karaoke":
        return {"role": "song"}
    if match := PART.fullmatch(normalized):
        return {"role": "stream_part", "number": int(match[1])}
    return {"role": "directory"}


def _file_role(path: Path, section: str | None) -> str:
    name = path.name.casefold()
    extension = path.suffix.casefold()
    if extension == ".part":
        return "partial_download"
    if name == "stream.json":
        return "stream_metadata"
    if name == "recording.json":
        return "recording_metadata"
    if name.endswith(".live_chat.json") or (section == "chat" and extension == ".json"):
        return "chat_log"
    if extension in {".jpg", ".jpeg", ".png", ".webp", ".avif"} and (path.stem.casefold() == "thumbnail" or name.startswith("thumbnail-")):
        return "thumbnail"
    if extension in MEDIA_ROLES:
        return {"original_audio": "original_audio", "muted_sections": "muted_segment"}.get(
            section, MEDIA_ROLES[extension]
        )
    return "json" if extension == ".json" else "file"


def archive_root_path(root: str | os.PathLike[str]) -> Path:
    root_path = Path(root).resolve(strict=True)
    if os.name == "nt":
        # Descendants can exceed MAX_PATH even when the root is short.
        absolute = str(root_path)
        if not absolute.startswith("\\\\?\\"):
            prefix = "\\\\?\\UNC\\" if absolute.startswith("\\\\") else "\\\\?\\"
            root_path = Path(prefix + absolute.removeprefix("\\\\"))
    if not root_path.is_dir():
        raise NotADirectoryError(str(root_path))
    return root_path


def scan_archive(root: str | os.PathLike[str]) -> ArchiveEntry:
    """Inventory the archive without opening media or following child links.

    Filesystem errors propagate so callers can detect incomplete scans.
    The explicitly supplied root may itself be a link to the archive.
    """
    root_path = archive_root_path(root)

    def visit(
        path: Path,
        parent_role: str | None = None,
        platform: str | None = None,
        section: str | None = None,
    ) -> ArchiveEntry:
        relative_path = path.relative_to(root_path).as_posix()
        info = path.lstat()
        fields = {"name": path.name, "path": relative_path, "platform": platform}
        junction = os.name == "nt" and info.st_reparse_tag == stat.IO_REPARSE_TAG_MOUNT_POINT
        if stat.S_ISLNK(info.st_mode) or junction:
            return ArchiveEntry(**fields, kind="link", role="link", link_target=os.readlink(path))
        if stat.S_ISDIR(info.st_mode):
            metadata = _directory_metadata(path.name, parent_role) if parent_role else {"role": "root"}
            role = metadata["role"]
            fields.update(metadata)
            if role in {"chat", "original_audio", "muted_sections"}:
                section = role
            children = tuple(
                visit(child, role, fields["platform"], section)
                for child in sorted(path.iterdir(), key=lambda child: child.name)
            )
            return ArchiveEntry(**fields, kind="directory", children=children)
        if stat.S_ISREG(info.st_mode):
            return ArchiveEntry(**fields, kind="file", role=_file_role(path, section), size_bytes=info.st_size)
        return ArchiveEntry(**fields, kind="special", role="special")

    return visit(root_path)



def build_streams(archive: ArchiveEntry) -> tuple[Stream, ...]:
    """Build events in stream-number order from a scanned archive root.

    The None platform key represents recordings directly in the date folder.
    A part retains its original number, including gaps.
    """
    streams = []
    days = [
        day
        for entry in archive.children
        for day in (entry.children if entry.role == "streams" else (entry,))
    ]
    for day in days:
        if day.role != "stream_day" or day.number is None:
            continue

        parts_by_platform = {}
        for container in (day, *(child for child in day.children if child.role == "platform")):
            numbered = [
                StreamPart(child.number, child)
                for child in container.children
                if child.role == "stream_part" and child.number is not None
            ]
            parts = sorted(numbered, key=lambda part: part.number or 0)
            if any(child.role == "video" for child in container.children):
                parts.insert(0, StreamPart(None, container))
            if parts or container is not day:
                parts_by_platform[container.platform] = tuple(parts)

        streams.append(Stream(day.number, day.date, day, parts_by_platform))

    return tuple(sorted(streams, key=lambda stream: stream.number))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("root", help="path to the archive directory")
    parser.add_argument("--streams", action="store_true", help="export ordered stream events")
    args = parser.parse_args()
    try:
        archive = scan_archive(args.root)
    except OSError as exc:
        parser.exit(1, f"{parser.prog}: {exc}\n")
    sys.stdout.reconfigure(encoding="utf-8", errors="backslashreplace")
    if args.streams:
        output = []
        for stream in build_streams(archive):
            output.append({
                "number": stream.number,
                "date": stream.date,
                "entry": asdict(stream.entry),
                "platforms": [
                    {
                        "platform": platform,
                        "parts": [
                            {"number": part.number, "path": part.entry.path}
                            for part in parts
                        ],
                    }
                    for platform, parts in stream.parts_by_platform.items()
                ],
            })
    else:
        output = asdict(archive)
    json.dump(output, sys.stdout, ensure_ascii=False, indent=2)
    print()


if __name__ == "__main__":
    main()
