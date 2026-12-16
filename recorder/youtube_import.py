"""Download one admin-selected YouTube upload and attach it to an archive event."""

import os
import re
import subprocess
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen
from uuid import uuid4

from .files import read_json_file, write_json_file
from .paths import ARCHIVE, DATA
from .publish import duration_seconds, generate_thumbnail

BEST_FORMAT = ["-f", "bv[vcodec^=avc1][ext=mp4]+ba[acodec^=mp4a][ext=m4a]/b[vcodec^=avc1][acodec^=mp4a][ext=mp4]", "-S", "res,fps"]
ENDED_VIDEO = ["--match-filter", "live_status != is_live & live_status != is_upcoming"]


def existing_video_id(source):
    url = urlsplit(source.get("source_url") or "")
    return parse_qs(url.query).get("v", [url.path.rstrip("/").rsplit("/", 1)[-1]])[0]


def run_ytdlp(video_id, staging, shutdown, options, timeout, report=None):
    profile = Path(os.environ.get("VAULT_YOUTUBE_CHROME_PROFILE", "/var/lib/vault-youtube/chrome/Default"))
    if (profile / "Cookies").is_file() or (profile / "Network/Cookies").is_file():
        options = ["--cookies-from-browser", f"chrome+basictext:{profile}", *options]
    execute_ytdlp(video_id, staging, shutdown, options, timeout, report)


def execute_ytdlp(video_id, staging, shutdown, options, timeout, report=None):
    if report:
        options = ["--progress", "--newline", "--progress-template",
                   "download:VAULT_PROGRESS %(progress._percent_str)s", *options]
    args = [os.environ.get("YTDLP_BIN", "yt-dlp"), "--ignore-config", "--no-playlist", "--no-progress",
            "--js-runtimes", "node", "--socket-timeout", "30", *options,
            "-o", str(staging / "video.%(ext)s"), f"https://www.youtube.com/watch?v={video_id}"]
    logfile = staging / "downloader.log"
    with logfile.open("wb") as output, logfile.open("rb") as reader, subprocess.Popen(args, stdout=output, stderr=output) as process:
        deadline = time.monotonic() + timeout
        while process.poll() is None:
            if shutdown.wait(1) or time.monotonic() > deadline:
                process.kill()
                raise ValueError("The YouTube download was interrupted or timed out.")
            if report:
                latest = None
                while True:
                    position = reader.tell()
                    line = reader.readline()
                    if not line.endswith(b"\n"):
                        reader.seek(position)
                        break
                    match = re.fullmatch(rb"VAULT_PROGRESS\s+(\d+(?:\.\d+)?)%\s*", line)
                    if match:
                        latest = min(100, float(match[1]))
                if latest is not None:
                    report("video", latest)
        if process.returncode:
            reader.seek(max(0, reader.seek(0, os.SEEK_END) - 8192))
            details = reader.read().decode("utf-8", errors="replace").lower()
            for pattern, reason in (
                ("sign in", "YouTube requires sign-in for this request."),
                ("private video", "The YouTube video is private."),
                ("video unavailable", "The YouTube video is unavailable."),
                ("requested format is not available", "YouTube did not offer the requested format."),
                ("429", "YouTube is rate limiting the downloader (HTTP 429)."),
                ("403", "YouTube refused the media request (HTTP 403)."),
                ("timed out", "The connection to YouTube timed out."),
            ):
                if pattern in details:
                    raise ValueError(reason)
            raise ValueError(f"The YouTube downloader exited with code {process.returncode}.")


def preview_format(video_id, shutdown):
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise ValueError("The YouTube video ID is invalid.")
    with TemporaryDirectory(prefix="vault-youtube-preview-") as directory:
        staging = Path(directory)
        run_ytdlp(video_id, staging, shutdown,
                  [*ENDED_VIDEO, *BEST_FORMAT, "--skip-download", "--write-info-json"], 120)
        info = read_json_file(staging / "video.info.json", {})
    height, format_id = info.get("height"), info.get("format_id")
    if (info.get("id") != video_id or type(height) is not int or height < 1
            or not isinstance(format_id, str) or not re.fullmatch(r"[\w-]+(?:\+[\w-]+)?", format_id, re.ASCII)):
        raise ValueError("YouTube did not report a downloadable video with a known resolution.")
    return {"formatId": format_id, "height": height, "width": info.get("width"), "fps": info.get("fps")}


def download(video_id, staging, shutdown, report=None, approved=None):
    formats = BEST_FORMAT
    if approved:
        video, separator, audio = approved["formatId"].partition("+")
        selection = f"{video}[height={approved['height']}][vcodec^=avc1][ext=mp4]"
        selection += f"+{audio}[acodec^=mp4a][ext=m4a]" if separator else "[acodec^=mp4a]"
        formats = ["-f", selection]
    run_ytdlp(video_id, staging, shutdown, ["--write-info-json",
                        *ENDED_VIDEO, *formats, "--merge-output-format", "mp4"], 4 * 3600, report)
    video = staging / "video.mp4"
    info = read_json_file(staging / "video.info.json", {})
    if not video.is_file() or info.get("id") != video_id:
        raise ValueError("YouTube did not return a completed video for that link.")
    return video, info.get("title"), duration_seconds(video)


def download_chat(video_id, staging, shutdown):
    try:
        run_ytdlp(video_id, staging, shutdown, ["--skip-download", "--write-subs", "--sub-langs", "live_chat"], 1800)
    except ValueError as error:
        if shutdown.is_set():
            raise
        return None, "failed", f"Chat replay: {error}"
    chat = staging / "video.live_chat.json"
    if chat.is_file() and chat.stat().st_size:
        return chat, "attached", None
    return None, "unavailable", None


def fetch_youtube_thumbnail(video_id, poster):
    limit = 8 * 1024 * 1024
    for size in ("maxresdefault", "hqdefault"):
        try:
            with urlopen(f"https://i.ytimg.com/vi/{video_id}/{size}.jpg", timeout=10) as response:
                data = response.read(limit + 1)
            if len(data) > limit or not data.startswith(b"\xff\xd8") or not data.endswith(b"\xff\xd9"):
                continue
            poster.write_bytes(data)
            width = subprocess.check_output([
                os.environ.get("FFPROBE_PATH", "ffprobe"), "-v", "error", "-select_streams", "v:0",
                "-show_entries", "stream=width", "-of", "csv=p=0", str(poster),
            ], timeout=5, stderr=subprocess.DEVNULL)
            if int(width) >= 320:
                return True
        except (OSError, ValueError, subprocess.SubprocessError):
            continue
    poster.unlink(missing_ok=True)
    return False


def import_video(number, job, shutdown, report=lambda *_: None):
    recording = re.fullmatch(r"Streams/(\d+ - \d{2,4}-\d{2}-\d{2})/Twitch(?:/(\d+))?/(\d+)", job["recording"])
    video_id = job["videoId"]
    if not recording or not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise ValueError("The import request is invalid.")
    folder, twitch_part, index = recording.groups()
    requested_part = job.get("part", int(twitch_part) if twitch_part else None)
    if requested_part is not None and (type(requested_part) is not int or not 1 <= requested_part <= 9999):
        raise ValueError("The YouTube part number is invalid.")
    part = str(requested_part) if requested_part is not None else None
    streams = (ARCHIVE / "Streams").resolve()
    event = streams / folder
    owner = event / "Twitch" / (twitch_part or "") / "recording.json"
    if event.resolve() != event or owner.resolve() != owner or read_json_file(event / "stream.json", {}).get("number") != number:
        raise ValueError("The selected archive event is unavailable.")
    twitch = read_json_file(owner, {})["sources"][int(index)]
    youtube = event / "YouTube"
    target = youtube / (part or "")
    if target.resolve() != target:
        raise ValueError("The YouTube archive directory is invalid.")
    existing_parts = any(p.is_dir() and p.name.isdigit() for p in youtube.glob("*"))
    if (part and (youtube / "recording.json").exists()) or (not part and existing_parts):
        raise ValueError("This stream already uses a different YouTube layout. Match the existing numbered or unnumbered layout.")

    def sources():
        for sidecar in [youtube / "recording.json", *youtube.glob("[0-9]*/recording.json")]:
            if sidecar.resolve() == sidecar:
                for i, source in enumerate(read_json_file(sidecar, {}).get("sources", [])):
                    yield sidecar, i, source

    def imported_source():
        for sidecar, i, source in sources():
            if existing_video_id(source) == video_id:
                if sidecar.parent != target or source.get("vod_id") != twitch["vod_id"]:
                    raise ValueError("This YouTube video is already linked to another recording in this stream.")
                return sidecar, i, source
        return None

    def save_chat(chat):
        if chat is None:
            return None
        relative = f"Chat/youtube-{video_id}.live_chat.json"
        destination = target / relative
        if destination.parent.resolve() != destination.parent:
            raise ValueError("The YouTube chat directory is invalid.")
        destination.parent.mkdir(exist_ok=True)
        os.replace(chat, destination)
        return relative

    current = imported_source()
    recording_prefix = target.relative_to(ARCHIVE.resolve()).as_posix()
    if current and current[2].get("chat"):
        write_json_file(streams / ".vod-catalog-revision", uuid4().hex)
        return f"{recording_prefix}/{current[1]}", "attached", None
    with TemporaryDirectory(prefix=".youtube-import-", dir=event) as temporary:
        staging = Path(temporary)
        if not current:
            report("video")
            video, title, seconds = download(video_id, staging, shutdown, report, job.get("approvedFormat"))
            poster = staging / "thumbnail.jpg"
            has_poster = fetch_youtube_thumbnail(video_id, poster) or generate_thumbnail(video, poster, seconds)
        report("chat")
        chat, chat_status, chat_error = download_chat(video_id, staging, shutdown)
        lock = event / "stream.json.lock"
        handle = lock.open("x")
        with handle:
            try:
                if read_json_file(event / "stream.json", {}).get("pendingEdit"):
                    raise ValueError("A recording edit is pending. Retry the import after it finishes.")
                latest = imported_source()
                if latest:
                    sidecar, i, source = latest
                    if source.get("chat"):
                        chat_status = "attached"
                        chat_error = None
                    elif chat:
                        data = read_json_file(sidecar, {})
                        data["sources"][i]["chat"] = save_chat(chat)
                        write_json_file(sidecar, data, indent=2)
                    write_json_file(streams / ".vod-catalog-revision", uuid4().hex)
                    return f"{recording_prefix}/{i}", chat_status, chat_error
                if current:
                    raise ValueError("The previously imported recording changed. Retry the import.")
                target.mkdir(parents=True, exist_ok=True)
                sidecar = target / "recording.json"
                data = read_json_file(sidecar, {"schema_version": 1, "stream_number": number,
                                               "platform": "youtube", "part": int(part) if part else None, "sources": []})
                row = max((s.get("row_index", i) for _, i, s in sources() if s.get("vod_id") == twitch["vod_id"]), default=-1) + 1
                name = f"youtube-{video_id}{video.suffix}"
                thumbnail = f"youtube-{video_id}.jpg" if has_poster else None
                os.replace(video, target / name)
                if thumbnail:
                    os.replace(poster, target / thumbnail)
                chat_name = save_chat(chat)
                data["sources"].append({"vod_id": twitch["vod_id"], "row_index": row, "video": name,
                                        "chat": chat_name,
                                        "source_url": f"https://www.youtube.com/watch?v={video_id}",
                                        "title": title or twitch.get("title"), "duration_seconds": seconds,
                                        "chat_offset_seconds": 0, "tags_offset_seconds": 0,
                                        "annotations_from": Path(os.path.relpath(owner, target)).as_posix(), "thumbnail": thumbnail})
                write_json_file(sidecar, data, indent=2)
                write_json_file(streams / ".vod-catalog-revision", uuid4().hex)
                return f"{recording_prefix}/{len(data['sources']) - 1}", chat_status, chat_error
            finally:
                handle.close()
                lock.unlink(missing_ok=True)


def process_youtube_imports(shutdown):
    jobs = DATA / "youtube-imports"

    def save(file, job, **updates):
        write_json_file(file, {**job, **updates, "updatedAt": datetime.now(timezone.utc).isoformat()})

    while not shutdown.is_set():
        for file in sorted(jobs.glob("*.json")):
            if shutdown.is_set():
                return
            if not file.stem.isdigit():
                continue
            lock = file.with_suffix(".lock")
            try:
                handle = lock.open("x")
            except FileExistsError:
                continue
            try:
                job = read_json_file(file, {})
                if job.get("status") == "retrying":
                    if datetime.fromisoformat(job["nextRetryAt"]) > datetime.now(timezone.utc):
                        continue
                elif job.get("status") not in {"queued", "downloading"}:
                    continue
                save(file, job, status="downloading", nextRetryAt=None, stage=None, percent=None)
            except (OSError, ValueError, KeyError):
                continue
            finally:
                handle.close()
                lock.unlink(missing_ok=True)

            def retry(reason, **updates):
                failures = job.get("failures", 0) + 1
                delay = min(60 * 2 ** min(failures - 1, 6), 3600)
                next_attempt = datetime.now(timezone.utc) + timedelta(seconds=delay)
                save(file, job, status="retrying", error=reason, failures=failures,
                     nextRetryAt=next_attempt.isoformat(), **updates)

            try:
                def report(stage, percent=None):
                    save(file, job, status="downloading", nextRetryAt=None, stage=stage, percent=percent)

                if not job.get("approvedFormat"):
                    report("checking")
                    preview = preview_format(job["videoId"], shutdown)
                    save(file, job, status="awaiting_approval", preview=preview, error=None,
                         nextRetryAt=None, stage=None, percent=None)
                    continue
                imported, chat_status, chat_error = import_video(int(file.stem), job, shutdown, report)
                if chat_error:
                    retry(chat_error, importedRecording=imported, chatStatus=chat_status)
                else:
                    save(file, job, status="done", importedRecording=imported, chatStatus=chat_status,
                         error=None, nextRetryAt=None)
            except (OSError, ValueError, KeyError, IndexError, subprocess.SubprocessError) as error:
                if isinstance(error, ValueError):
                    message = str(error)
                elif isinstance(error, OSError):
                    message = error.strerror or "The recorder could not access an archive file or downloader."
                elif isinstance(error, subprocess.SubprocessError):
                    message = "FFmpeg could not prepare the browser-playable video."
                else:
                    message = "The selected recording is missing from its archive sidecar."
                if shutdown.is_set():
                    save(file, job, status="queued", nextRetryAt=None)
                else:
                    retry(message)
        shutdown.wait(5)
