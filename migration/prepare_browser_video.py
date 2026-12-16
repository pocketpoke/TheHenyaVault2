"""Create browser-compatible copies of archived MKV recordings, keeping the originals."""

import argparse
import json
import os
from pathlib import Path
import subprocess
from tempfile import NamedTemporaryFile
import time
from uuid import uuid4


def tracks(ffprobe, file):
    result = subprocess.run([ffprobe, "-v", "error", "-show_entries", "stream=codec_name,codec_type",
                             "-of", "json", str(file)], check=True, capture_output=True)
    return {kind: next((stream["codec_name"] for stream in json.loads(result.stdout)["streams"]
                        if stream["codec_type"] == kind), None) for kind in ("video", "audio")}


def convert(ffmpeg, ffprobe, original, output):
    codecs = tracks(ffprobe, original)
    if not codecs["video"]:
        raise ValueError(f"No video track in {original}")
    video = ["-c:v", "copy"] if codecs["video"] == "h264" else ["-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p"]
    audio = ["-c:a", "copy"] if codecs["audio"] in {"aac", None} else ["-c:a", "aac", "-b:a", "192k"]
    pending = output.with_name(f".{uuid4().hex}.mp4")
    try:
        subprocess.run([ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-i", str(original),
                        "-map", "0:v:0", "-map", "0:a:0?", *video, *audio, "-movflags", "+faststart", str(pending)], check=True)
        os.link(pending, output)
    finally:
        pending.unlink(missing_ok=True)


def publish_playback_files(sidecar, lock, copies):
    for attempt in range(60):
        try:
            handle = lock.open("x")
            break
        except FileExistsError:
            if attempt == 59:
                raise
            time.sleep(1)
    try:
        latest = json.loads(sidecar.read_bytes())
        for index, original, playback in copies:
            source = latest["sources"][index]
            if source["video"] != original:
                raise ValueError(f"Recording changed during conversion: {sidecar}")
            source.setdefault("playback_video", playback)
        with NamedTemporaryFile(dir=sidecar.parent, delete=False) as temporary:
            temporary.write((json.dumps(latest, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        pending = Path(temporary.name)
        try:
            pending.chmod(sidecar.stat().st_mode & 0o777)
            pending.replace(sidecar)
        finally:
            pending.unlink(missing_ok=True)
    finally:
        handle.close()
        lock.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--ffprobe", default="ffprobe")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    streams = args.root.resolve(strict=True) / "Streams"
    if not streams.is_dir():
        parser.error("Migrate the archive layout and metadata before preparing browser videos.")
    count = 0
    for sidecar in sorted(streams.glob("*/**/recording.json")):
        if sidecar.is_symlink() or not sidecar.resolve().is_relative_to(streams.resolve()):
            raise ValueError(f"Sidecar outside the archive: {sidecar}")
        metadata = json.loads(sidecar.read_bytes())
        copies = []
        for index, source in enumerate(metadata["sources"]):
            filename = source["video"]
            if Path(filename).suffix.lower() != ".mkv" or source.get("playback_video"):
                continue
            original = sidecar.parent / filename
            if original.resolve().parent != sidecar.parent.resolve() or not original.is_file():
                raise ValueError(f"Invalid original video: {original}")
            output = sidecar.parent / f"playback-{index + 1}.mp4"
            print(f"{original.relative_to(streams)} -> {output.name}")
            if args.apply:
                if not output.exists():
                    convert(args.ffmpeg, args.ffprobe, original, output)
                elif output.is_symlink() or tracks(args.ffprobe, output)["video"] != "h264":
                    raise ValueError(f"Conflicting playback file: {output}")
                copies.append((index, filename, output.name))
            count += 1
        if copies:
            stream = streams / sidecar.relative_to(streams).parts[0]
            publish_playback_files(sidecar, stream / "stream.json.lock", copies)
    print(f"{'Prepared' if args.apply else 'Would prepare'} {count} MKV recordings.")


if __name__ == "__main__":
    main()
