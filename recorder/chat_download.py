"""Attach Twitch chat to published recordings without blocking capture."""

import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory, TemporaryFile
from threading import Event
import time
from uuid import uuid4

from .files import read_json_file, write_json_file
from .paths import ARCHIVE, DATA


class ChatDownloadError(RuntimeError):
    """A safe explanation for the recorder dashboard."""


def download_chat(video_id, target, shutdown, heartbeat):
    command = [os.environ.get("TWITCHDL_BIN", "TwitchDownloaderCLI"), "chatdownload",
               "--id", video_id, "-E", "-o", str(target)]
    with TemporaryFile() as log, subprocess.Popen(command, stdout=log, stderr=log) as process:
        deadline = time.monotonic() + 30 * 60
        next_heartbeat = time.monotonic() + 15
        while process.poll() is None:
            stopped = shutdown.wait(1)
            if stopped or time.monotonic() > deadline:
                process.kill()
                raise ChatDownloadError("The download was interrupted." if stopped else "The download timed out.")
            if time.monotonic() >= next_heartbeat:
                heartbeat()
                next_heartbeat = time.monotonic() + 15
        if process.returncode:
            log.seek(max(0, log.seek(0, os.SEEK_END) - 8192))
            output = log.read().decode(errors="replace").lower()
            for pattern, reason in [
                (r"\b429\b|too many requests|rate limit", "Twitch rate-limited the download."),
                (r"\b401\b|\b403\b|unauthorized|forbidden", "Twitch denied access to the chat replay."),
                (r"\b404\b|not found|deleted", "Twitch could not find the chat replay."),
                (r"timed out|timeout", "The connection to Twitch timed out."),
            ]:
                if re.search(pattern, output):
                    raise ChatDownloadError(reason)
            raise ChatDownloadError(f"TwitchDownloader exited with code {process.returncode}.")
    try:
        replay = json.loads(target.read_bytes())
    except (FileNotFoundError, ValueError) as error:
        raise ChatDownloadError("TwitchDownloader did not produce a readable chat replay.") from error
    if not isinstance(replay, dict) or not isinstance(replay.get("comments"), list):
        raise ChatDownloadError("TwitchDownloader returned a file without chat messages.")


def attach_chat(event, video_id, shutdown, heartbeat):
    twitch = event / "Twitch"
    file = twitch / "recording.json"
    with TemporaryDirectory(prefix=".chat-", dir=twitch) as temporary:
        output = Path(temporary) / "chat.json"
        download_chat(video_id, output, shutdown, heartbeat)
        # Use the same lock as the VOD editor and reread its latest changes.
        lock = event / "stream.json.lock"
        try:
            handle = lock.open("x")
        except FileExistsError as error:
            raise ChatDownloadError("The VOD is being edited.") from error
        try:
            if read_json_file(event / "stream.json", {}).get("pendingEdit"):
                raise ChatDownloadError("A VOD edit is pending.")
            sidecar = read_json_file(file, {})
            source = sidecar["sources"][0]
            if source.get("chat"):
                return
            chat = twitch / "Chat"
            chat.mkdir(exist_ok=True)
            os.replace(output, chat / "twitch-chat.json")
            source["chat"] = "Chat/twitch-chat.json"
            source["source_url"] = f"https://www.twitch.tv/videos/{video_id}"
            write_json_file(file, sidecar, indent=2)
            write_json_file(event.parent / ".vod-catalog-revision", uuid4().hex)
        finally:
            handle.close()
            lock.unlink()


def save_chat_status(stream_id, status, report_failure, reason=None):
    try:
        status_file = DATA / "twitch-chat-jobs" / f"{stream_id}.json"
        state = {"status": status, "reason": reason}
        if read_json_file(status_file, {}) != state or status == "downloading":
            write_json_file(status_file, state)
    except (OSError, ValueError) as error:
        report_failure(stream_id, error)


def process_chat_jobs(shutdown: Event, wake: Event, find_video, report_failure):
    retries = {}
    root = ARCHIVE / "Streams"
    jobs = DATA / "twitch-chat-jobs"
    while not shutdown.is_set():
        wake.clear()
        ids = None
        requests = {request.stem: request for request in jobs.glob("*.retry")}
        for event in sorted(root.glob("* - *"), reverse=True):
            if shutdown.is_set():
                return
            stream_id = ""
            try:
                metadata = read_json_file(event / "stream.json", {})
                stream_id = str(metadata.get("twitch_stream_id") or "")
                if not re.fullmatch(r"\d+", stream_id):
                    continue
                request = requests.pop(stream_id, None)
                if request:
                    request.unlink(missing_ok=True)
                elif retries.get(event, 0) > time.monotonic():
                    continue
                sidecar = read_json_file(event / "Twitch" / "recording.json", {})
                source = (sidecar.get("sources") or [{}])[0]
                if source.get("chat"):
                    save_chat_status(stream_id, "done", report_failure)
                    continue
                retries[event] = time.monotonic() + 120
                source_url = str(source.get("source_url") or "")
                match = re.fullmatch(r"https://www\.twitch\.tv/videos/(\d+)", source_url)
                if match:
                    video_id = match[1]
                else:
                    if ids is None:
                        try:
                            ids = find_video()
                        except OSError as error:
                            raise ChatDownloadError("The Twitch VOD lookup failed.") from error
                    video_id = ids.get(stream_id)
                    if not video_id:
                        save_chat_status(stream_id, "waiting", report_failure)
                if video_id:
                    def heartbeat():
                        save_chat_status(stream_id, "downloading", report_failure)

                    heartbeat()
                    attach_chat(event, video_id, shutdown, heartbeat)
                    save_chat_status(stream_id, "done", report_failure)
                    retries.pop(event, None)
            except (OSError, ValueError, RuntimeError, KeyError, IndexError) as error:
                if re.fullmatch(r"\d+", stream_id):
                    if isinstance(error, ChatDownloadError):
                        reason = str(error)
                    elif isinstance(error, FileNotFoundError) and error.filename == os.environ.get("TWITCHDL_BIN", "TwitchDownloaderCLI"):
                        reason = "TwitchDownloaderCLI could not be started. Check the worker configuration."
                    elif isinstance(error, OSError):
                        reason = "The worker could not access a recorder or archive file."
                    else:
                        reason = "The recording metadata could not be read. Check the recorder log."
                    save_chat_status(stream_id, "retrying", report_failure, reason)
                if not shutdown.is_set():
                    report_failure(event.name, error)
        for request in requests.values():
            try:
                request.unlink(missing_ok=True)
            except OSError as error:
                report_failure(request.stem, error)
        for _ in range(30):
            if wake.wait(2) or next(jobs.glob("*.retry"), None):
                break
