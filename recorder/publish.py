"""Publish a finished capture as an atomic archive event."""

from contextlib import contextmanager
from datetime import date
import os
from random import uniform
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
from uuid import uuid4

from .files import read_json_file, write_json_file
from .paths import ARCHIVE


@contextmanager
def archive_lock(root):
    with (root / ".publish.lock").open("a+b") as lock:
        if os.name == "nt":
            import msvcrt
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def archive_events(root):
    for entry in root.iterdir():
        match = re.fullmatch(r"(\d+) - \d{2,4}-\d{2}-\d{2}", entry.name)
        if entry.is_dir() and match:
            identifier = int(match[1])
            event = read_json_file(entry / "stream.json", {})
            yield identifier, event


def ffmpeg():
    return os.environ.get("FFMPEG_PATH") or "ffmpeg"


def duration_seconds(video):
    result = subprocess.run([ffmpeg(), "-hide_banner", "-nostdin", "-i", str(video),
                             "-map", "0:v:0", "-c", "copy", "-t", "0", "-f", "null", "-"],
                            capture_output=True, text=True, timeout=30)
    match = re.search(r"Duration:\s+(\d+):(\d+):(\d+(?:\.\d+)?)", result.stderr)
    if result.returncode or not match:
        raise ValueError("The capture does not have a readable video stream and duration.")
    hours, minutes, seconds = map(float, match.groups())
    duration = hours * 3600 + minutes * 60 + seconds
    if duration <= 0:
        raise ValueError("The capture is empty.")
    return duration


def generate_thumbnail(video, poster, length):
    for offset in (uniform(length * 0.05, length * 0.95), 0):
        preview = subprocess.run([ffmpeg(), "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
                                  "-ss", str(offset), "-i", str(video),
                                  "-frames:v", "1", "-vf", "scale=640:-2", str(poster)],
                                 capture_output=True, timeout=30)
        if preview.returncode == 0 and poster.is_file() and poster.stat().st_size:
            return poster.name
    return None


def publish_capture(recording_dir, meta, archive=ARCHIVE):
    if meta.get("status") != "completed" or not meta.get("id"):
        raise ValueError("Only completed recordings can be published.")
    day = date.fromisoformat(meta["stream_date_eastern"]).isoformat()
    root = Path(archive) / "Streams"
    root.mkdir(parents=True, exist_ok=True)
    with archive_lock(root):
        events = list(archive_events(root))
        existing = next((number for number, event in events if event.get("live_recording_id") == meta["id"]), None)
        if existing is not None:
            write_json_file(root / ".vod-catalog-revision", uuid4().hex)
            return existing
        video = Path(recording_dir) / "stream.mp4"
        if video.is_symlink() or not video.is_file() or not video.stat().st_size:
            raise ValueError("The capture has no finalized MP4.")
        length = duration_seconds(video)
        number = max((number for number, _ in events), default=0) + 1
        with TemporaryDirectory(prefix=".publish-", dir=root) as temporary:
            event = Path(temporary) / f"{number} - {day}"
            twitch = event / "Twitch"
            twitch.mkdir(parents=True)
            destination = twitch / "stream.mp4"
            try:
                os.link(video, destination)
            except OSError:
                shutil.copy2(video, destination)
            poster = twitch / "thumbnail.jpg"
            thumbnail = generate_thumbnail(video, poster, length)
            names = list(dict.fromkeys(category["game_name"] for category in meta.get("game_categories", [])
                                       if category.get("game_name")))
            write_json_file(event / "stream.json", {
                "schema_version": 1, "number": number, "date": day, "live_recording_id": meta["id"],
                "twitch_stream_id": meta.get("stream_id"),
            }, indent=2)
            write_json_file(twitch / "recording.json", {
                "schema_version": 1, "stream_number": number, "platform": "twitch", "part": None,
                "sources": [{
                    "vod_id": str(number), "video": destination.name, "chat": None, "thumbnail": thumbnail,
                    "source_url": meta.get("twitch_url") or meta.get("latest_twitch_url"),
                    "title": meta.get("title") or "Untitled stream", "duration_seconds": length,
                    "chat_offset_seconds": meta.get("twitch_chat_offset_seconds") or 0,
                    "tags_offset_seconds": 0, "tags": [], "categories": [{"name": name} for name in names],
                    "started_at": meta.get("started_at"), "recording_started_at": meta.get("recording_started_at"),
                    "ended_at": meta.get("ended_at"), "integrity_flags": meta.get("integrity_flags", []),
                }],
            }, indent=2)
            os.rename(event, root / event.name)
        write_json_file(root / ".vod-catalog-revision", uuid4().hex)
        return number
