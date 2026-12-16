#!/usr/bin/env python3
"""Long-running Twitch live recorder service."""

from __future__ import annotations

import json
import os
import signal
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from dataclasses import dataclass
from datetime import datetime, timezone

from .logging_utils import configure_logging, get_logger, log_event, summarize_exception
from .paths import DATA, LIVE_RECORDINGS_DIR
from .files import read_json_file
from .publish import ffmpeg, publish_capture
from .chat_download import process_chat_jobs
from .youtube_import import process_youtube_imports
from .store import (
    consume_events,
    eastern_now,
    load_settings,
    recording_dir_for,
    save_api_access_token,
    save_recording_meta,
    save_state,
)

log = get_logger(__name__)
CHANNEL_LOGIN = "henyathegenius"
HELIX_BASE = "https://api.twitch.tv/helix"
TOKEN_URL = "https://id.twitch.tv/oauth2/token"
EVENTSUB_URL = "https://api.twitch.tv/helix/eventsub/subscriptions"
POLL_INTERVAL_SECONDS = 60
SUBSCRIPTION_REFRESH_SECONDS = 900
VOD_DISCOVERY_DELAY_SECONDS = 300
MAX_RECOVERY_SECONDS = 900
DOWNLOAD_START_GRACE_SECONDS = 30
DOWNLOAD_STALL_SECONDS = 120
DOWNLOAD_CHECK_INTERVAL_SECONDS = 5
RECOVERY_CONFIRM_SECONDS = 15
TOKEN_REFRESH_MARGIN_SECONDS = 300
shutdown = threading.Event()
chat_wake = threading.Event()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def build_base_url() -> str:
    public_base = (os.environ.get("VAULT_RECORDER_PUBLIC_URL") or "").strip().rstrip("/")
    if public_base:
        return public_base
    return ""


def request_json(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    data: dict | None = None,
) -> dict:
    encoded = None
    request_headers = dict(headers or {})
    if data is not None:
        encoded = json.dumps(data).encode("utf-8")
        request_headers.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=encoded, headers=request_headers, method=method)
    with urllib.request.urlopen(req, timeout=30) as response:
        payload = response.read()
    try:
        return json.loads(payload or b"{}")
    except (json.JSONDecodeError, ValueError):
        return {}


def request_form_json(url: str, form_data: dict[str, str]) -> dict:
    body = urllib.parse.urlencode(form_data).encode("utf-8")
    req = urllib.request.Request(
        url, data=body, headers={"Content-Type": "application/x-www-form-urlencoded"}, method="POST"
    )
    with urllib.request.urlopen(req, timeout=30) as response:
        payload = response.read()
    return json.loads(payload or b"{}")


def parse_iso_datetime(value: str | None) -> datetime | None:
    clean = str(value or "").strip()
    if not clean:
        return None
    try:
        return datetime.fromisoformat(clean.replace("Z", "+00:00"))
    except ValueError:
        return None


def calculate_chat_offset_seconds(meta: dict) -> int:
    twitch_started_at = parse_iso_datetime(meta.get("started_at"))
    recording_started_at = parse_iso_datetime(meta.get("recording_started_at"))
    if not twitch_started_at or not recording_started_at:
        return 0
    delay_seconds = (recording_started_at - twitch_started_at).total_seconds()
    return -int(round(delay_seconds))


def token_is_valid(settings: dict[str, str]) -> bool:
    access_token = str(settings.get("api_access_token", "")).strip()
    if not access_token:
        return False
    expires_at = parse_iso_datetime(settings.get("api_access_token_expires_at"))
    if expires_at is None:
        return False
    return (expires_at - datetime.now(timezone.utc)).total_seconds() > TOKEN_REFRESH_MARGIN_SECONDS


def get_app_access_token(settings: dict[str, str]) -> tuple[str | None, int]:
    if not settings.get("client_id") or not settings.get("client_secret"):
        return None, 0
    response = request_form_json(
        TOKEN_URL,
        {
            "client_id": settings["client_id"],
            "client_secret": settings["client_secret"],
            "grant_type": "client_credentials",
        },
    )
    access_token = str(response.get("access_token", "")).strip() or None
    try:
        expires_in = max(0, int(response.get("expires_in", 0) or 0))
    except (TypeError, ValueError):
        expires_in = 0
    return access_token, expires_in


def ensure_api_access_token(settings: dict[str, str], *, force_refresh: bool = False) -> str | None:
    if not force_refresh and token_is_valid(settings):
        return str(settings.get("api_access_token", "")).strip() or None
    access_token, expires_in = get_app_access_token(settings)
    if not access_token:
        return None
    expires_at = None
    if expires_in > 0:
        expires_at = datetime.fromtimestamp(time.time() + expires_in, tz=timezone.utc).isoformat()
    settings["api_access_token"] = access_token
    settings["api_access_token_expires_at"] = expires_at
    save_api_access_token(access_token, expires_at)
    return access_token


def get_api_headers(settings: dict[str, str]) -> dict[str, str]:
    access_token = ensure_api_access_token(settings)
    if not access_token:
        raise RuntimeError("missing_api_access_token")
    return {"Authorization": f"Bearer {access_token}", "Client-Id": settings["client_id"]}


def resolve_broadcaster(settings: dict[str, str]) -> dict | None:
    payload = request_json(
        HELIX_BASE + "/users?login=" + urllib.parse.quote(CHANNEL_LOGIN),
        headers=get_api_headers(settings),
    )
    data = payload.get("data") or []
    return data[0] if data else None


def fetch_stream(settings: dict[str, str]) -> dict | None:
    payload = request_json(
        HELIX_BASE + "/streams?user_login=" + urllib.parse.quote(CHANNEL_LOGIN),
        headers=get_api_headers(settings),
    )
    data = payload.get("data") or []
    return data[0] if data else None


def find_twitch_archives(settings: dict[str, str], broadcaster_id: str) -> dict[str, str]:
    payload = request_json(
        HELIX_BASE
        + "/videos?user_id="
        + urllib.parse.quote(broadcaster_id)
        + "&type=archive&first=100",
        headers=get_api_headers(settings),
    )
    return {str(video["stream_id"]): str(video["id"]) for video in payload.get("data") or []
            if video.get("stream_id") and str(video.get("id", "")).isdigit()}


def chat_video_ids():
    settings = load_settings()
    if not settings.get("client_id") or not settings.get("client_secret"):
        return {}
    broadcaster = resolve_broadcaster(settings)
    return find_twitch_archives(settings, str(broadcaster["id"])) if broadcaster else {}


def log_chat_failure(event, error):
    log_event(log, 30, "live_recorder.chat_retry", "Twitch chat will be retried",
              recording=event, error=summarize_exception(error))


def list_eventsub_subscriptions(client_id: str, app_token: str) -> list[dict]:
    payload = request_json(
        EVENTSUB_URL, headers={"Authorization": f"Bearer {app_token}", "Client-Id": client_id}
    )
    return payload.get("data") or []


def ensure_eventsub_subscriptions(settings: dict[str, str], broadcaster_id: str) -> str:
    base_url = build_base_url()
    if not base_url:
        return "polling-only"
    app_token = ensure_api_access_token(settings)
    if not app_token:
        return "missing-app-token"
    callback = base_url + "/webhooks/twitch/eventsub"
    subscriptions = list_eventsub_subscriptions(settings["client_id"], app_token)
    existing = {
        (item.get("type"), (item.get("condition") or {}).get("broadcaster_user_id"))
        for item in subscriptions
        if (item.get("transport") or {}).get("callback") == callback
    }
    secret = settings.get("webhook_secret", "")
    for sub_type in ("stream.online", "stream.offline"):
        if (sub_type, broadcaster_id) in existing:
            continue
        request_json(
            EVENTSUB_URL,
            method="POST",
            headers={"Authorization": f"Bearer {app_token}", "Client-Id": settings["client_id"]},
            data={
                "type": sub_type,
                "version": "1",
                "condition": {"broadcaster_user_id": broadcaster_id},
                "transport": {"method": "webhook", "callback": callback, "secret": secret},
            },
        )
    return "ok"


def build_recording_meta(stream: dict, detection_source: str) -> tuple[str, str, dict]:
    stream_id = str(stream.get("id") or "").strip() or now_iso().replace(":", "-")
    title = str(stream.get("title") or "Untitled stream").strip()
    started_at = str(stream.get("started_at") or now_iso())
    stream_date = (
        datetime.fromisoformat(started_at.replace("Z", "+00:00"))
        .astimezone(eastern_now().tzinfo)
        .date()
        .isoformat()
    )
    recording_id = f"{stream_date}-{stream_id}"
    recording_dir = recording_dir_for(recording_id, stream_date)
    meta = {
        "id": recording_id,
        "channel_login": CHANNEL_LOGIN,
        "stream_id": stream_id,
        "twitch_video_id": None,
        "twitch_url": None,
        "latest_twitch_url": None,
        "title": title,
        "created_at": now_iso(),
        "started_at": started_at,
        "recording_started_at": None,
        "twitch_chat_offset_seconds": 0,
        "ended_at": None,
        "stream_date_eastern": stream_date,
        "status": "recording",
        "auto_publish": True,
        "media_rel_path": "stream.mp4",
        "has_integrity_issues": False,
        "integrity_flags": [],
        "detection_sources": [detection_source],
        "attempt_count": 0,
        "game_categories": [],
    }
    record_stream_category(meta, stream, started_at)
    return recording_id, recording_dir, meta


def record_stream_category(meta: dict, stream: dict, observed_at: str | None = None) -> None:
    """Record category transitions from Twitch stream snapshots."""
    game_name = str(stream.get("game_name") or "").strip()
    if not game_name:
        return
    game_id = str(stream.get("game_id") or "").strip()
    timestamp = observed_at or now_iso()
    categories = meta.setdefault("game_categories", [])
    current = categories[-1] if categories else None
    if current and current.get("game_id") == game_id and current.get("game_name") == game_name:
        return
    if current and not current.get("ended_at"):
        current["ended_at"] = timestamp
    categories.append(
        {
            "game_id": game_id,
            "game_name": game_name,
            "started_at": timestamp,
            "ended_at": None,
        }
    )


def close_stream_category(meta: dict, ended_at: str | None = None) -> None:
    categories = meta.get("game_categories") or []
    if categories and not categories[-1].get("ended_at"):
        categories[-1]["ended_at"] = ended_at or now_iso()


def format_stream_offset(meta: dict, at: float | None = None) -> str:
    started_at_str = meta.get("started_at")
    if not started_at_str:
        return ""
    dt = parse_iso_datetime(started_at_str)
    if not dt:
        return ""
    offset_seconds = int((time.time() if at is None else at) - dt.timestamp())
    if offset_seconds < 0:
        offset_seconds = 0
    hours = offset_seconds // 3600
    minutes = (offset_seconds % 3600) // 60
    seconds = offset_seconds % 60
    if hours > 0:
        return f"{hours}h{minutes:02d}m{seconds:02d}s"
    return f"{minutes}m{seconds:02d}s"


def update_flag(meta: dict, flag: str, at: float | None = None) -> None:
    offset = format_stream_offset(meta, at)
    flag_val = f"{flag} @ {offset}" if offset else flag

    if flag_val not in meta["integrity_flags"]:
        meta["integrity_flags"].append(flag_val)
        log_event(
            log,
            30,
            f"live_recorder.integrity_issue.{flag}",
            f"Integrity issue logged: {flag}",
            recording_id=meta.get("id"),
            vod_offset=offset or "unknown",
        )
    meta["has_integrity_issues"] = True


def append_detection(meta: dict, source: str) -> None:
    if source not in meta["detection_sources"]:
        meta["detection_sources"].append(source)


def get_media_size(path: str) -> int | None:
    try:
        return os.path.getsize(path)
    except OSError:
        return None


def get_active_download_size(path: str) -> int | None:
    # Some downloaders write to "<target>.part" while the main output is still in progress.
    part_size = get_media_size(path + ".part")
    if part_size is not None:
        return part_size
    return get_media_size(path)


def monitor_download_progress(
    output_path: str,
    last_size: int | None,
    last_progress_at: float,
    started_at: float,
    now: float,
) -> tuple[int | None, float, bool]:
    current_size = get_active_download_size(output_path)
    if current_size is not None and (last_size is None or current_size != last_size):
        return current_size, now, False
    grace_period = DOWNLOAD_START_GRACE_SECONDS if last_size is None else DOWNLOAD_STALL_SECONDS
    return (
        current_size,
        last_progress_at,
        (now - last_progress_at) >= grace_period and (now - started_at) >= grace_period,
    )


@dataclass
class DownloadProcess:
    process: subprocess.Popen
    output_handle: object
    error_handle: object


def build_streamlink_command(settings: dict[str, str]) -> list[str]:
    browser_auth_token = str(settings.get("browser_auth_token", "")).strip()
    command = [
        os.environ.get("STREAMLINK_BIN", "streamlink"),
        "--stdout",
        "--ringbuffer-size",
        "64M",
        "--retry-open",
        "10",
        "--retry-streams",
        "10",
        "--retry-max",
        "0",
        "--stream-segment-attempts",
        "6",
        "--stream-segment-threads",
        "3",
        "--stream-segment-timeout",
        "20",
        "--stream-timeout",
        "120",
        "--stream-segmented-queue-deadline",
        "0",
        "--hls-live-edge",
        "6",
        "--hls-playlist-reload-attempts",
        "10",
        "--progress",
        "no",
        "--default-stream",
        "best",
        "--twitch-disable-hosting",
        "--twitch-api-header",
        f"Authorization=OAuth {browser_auth_token}",
        f"https://www.twitch.tv/{CHANNEL_LOGIN}",
        "best",
    ]
    return command


def start_download_process(settings: dict[str, str], output_path: str) -> DownloadProcess:
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    output_handle = open(output_path, "ab")
    error_handle = tempfile.TemporaryFile(mode="w+t", encoding="utf-8", errors="replace")
    command = build_streamlink_command(settings)
    try:
        process = subprocess.Popen(command, stdout=output_handle, stderr=error_handle)
    except BaseException:
        output_handle.close()
        error_handle.close()
        raise
    return DownloadProcess(process=process, output_handle=output_handle, error_handle=error_handle)


def collect_process_output(proc: DownloadProcess) -> tuple[list[str], list[str]]:
    stdout_lines: list[str] = []
    stderr_lines: list[str] = []
    with proc.error_handle:
        proc.error_handle.seek(0)
        stderr_lines.extend(line.rstrip() for line in proc.error_handle if line.rstrip())
    return stdout_lines[-50:], stderr_lines[-50:]


def stop_download_process(proc: DownloadProcess) -> None:
    proc.process.terminate()
    try:
        proc.process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.process.kill()
        proc.process.wait(timeout=5)
    finally:
        try:
            proc.output_handle.close()
        except OSError:
            pass


def remux_to_mp4(recording_dir: str) -> str | None:
    source_path = os.path.join(recording_dir, "stream.ts")
    target_path = os.path.join(recording_dir, "stream.mp4")
    if not os.path.isfile(source_path):
        return None
    pending = os.path.join(recording_dir, ".finalizing.mp4")
    result = subprocess.run(
        [ffmpeg(), "-nostdin", "-y", "-i", source_path, "-c", "copy", pending],
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        Path(pending).unlink(missing_ok=True)
        return None
    os.replace(pending, target_path)
    try:
        os.remove(source_path)
    except OSError:
        pass
    return target_path


def publish_completed_recording(directory, meta):
    if (not meta.get("auto_publish") or meta.get("status") != "completed"
            or meta.get("published_stream_number") or "recorder_stopped" in meta.get("integrity_flags", [])):
        return
    try:
        if meta.get("media_rel_path") == "stream.ts":
            if not (Path(directory) / "stream.mp4").is_file() and not remux_to_mp4(str(directory)):
                raise ValueError("Video finalization failed.")
            meta["media_rel_path"] = "stream.mp4"
        meta["published_stream_number"] = publish_capture(directory, meta)
        meta["published_at"] = now_iso()
        meta.pop("publish_error", None)
        chat_wake.set()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        meta["publish_error"] = str(error)
    save_recording_meta(str(directory), meta)


def retry_publication():
    root = Path(LIVE_RECORDINGS_DIR)
    if not root.is_dir():
        return
    for directory in root.iterdir():
        if shutdown.is_set():
            return
        if directory.is_dir() and not directory.is_symlink():
            meta = read_json_file(directory / "recording.json", {})
            publish_completed_recording(directory, meta)


def discover_twitch_vod(settings: dict[str, str], broadcaster_id: str, meta: dict) -> None:
    if meta.get("twitch_video_id"):
        return
    started_at = meta.get("started_at")
    if not started_at:
        return
    age_seconds = (
        time.time() - datetime.fromisoformat(started_at.replace("Z", "+00:00")).timestamp()
    )
    if age_seconds < VOD_DISCOVERY_DELAY_SECONDS:
        return
    video_id = find_twitch_archives(settings, broadcaster_id).get(str(meta.get("stream_id")))
    if not video_id:
        return
    meta["twitch_video_id"] = video_id
    meta["latest_twitch_url"] = f"https://www.twitch.tv/videos/{video_id}"
    meta["twitch_url"] = meta["latest_twitch_url"]


def process_pending_events(meta: dict | None) -> str | None:
    next_action = None
    for event in consume_events():
        event_type = str(event.get("type", "")).strip()
        if event_type in ("stream.online", "stream.offline"):
            save_state(last_signal_at=now_iso())
        if event_type == "stream.online":
            next_action = "online"
            if meta is not None:
                append_detection(meta, "eventsub")
        elif event_type == "stream.offline":
            next_action = "offline"
        elif event_type == "eventsub_revocation":
            save_state(
                subscription_health="revoked",
                last_error=(event.get("payload", {}).get("subscription", {}) or {}).get("status"),
            )
    return next_action


def recording_stream_is_live(settings: dict[str, str], meta: dict) -> bool:
    try:
        stream = fetch_stream(settings)
    except (OSError, ValueError, RuntimeError) as error:
        log_event(log, 30, "live_recorder.stream_check_failed", "Failed to refresh live status while recording",
                  exc_info=True, error=summarize_exception(error))
        return False
    return bool(stream and str(stream.get("id")) == str(meta.get("stream_id")))


def run_recording_session(
    settings: dict[str, str], stream: dict, detection_source: str, broadcaster_id: str
) -> None:
    recording_id, recording_dir, meta = build_recording_meta(stream, detection_source)
    os.makedirs(recording_dir, exist_ok=True)
    ts_path = os.path.join(recording_dir, "stream.ts")
    save_recording_meta(recording_dir, meta)
    save_state(
        status="recording",
        enabled=True,
        current_recording_id=recording_id,
        current_stream_id=meta["stream_id"],
        message=meta["title"],
        last_error=None,
    )
    outage_started_at = None
    pending_stall_at = None
    last_category_check_at = 0.0

    while True:
        meta["attempt_count"] = int(meta.get("attempt_count") or 0) + 1
        save_recording_meta(recording_dir, meta)
        proc = start_download_process(settings, ts_path)
        save_state(
            status="recording",
            message=f"Recording {meta['title']}",
            current_recording_id=recording_id,
        )
        download_started_at = time.time()
        last_progress_at = download_started_at
        last_size = get_active_download_size(ts_path)
        resumed_at = None
        if not meta.get("recording_started_at"):
            meta["recording_started_at"] = now_iso()
            meta["twitch_chat_offset_seconds"] = calculate_chat_offset_seconds(meta)
            save_recording_meta(recording_dir, meta)
        offline_event_received = False
        while True:
            if shutdown.is_set():
                stop_download_process(proc)
                update_flag(meta, "recorder_stopped")
                break
            event_signal = process_pending_events(meta)
            if event_signal == "offline":
                offline_event_received = True
                if proc.process.poll() is None:
                    stop_download_process(proc)
                break
            if proc.process.poll() is not None:
                break
            now = time.time()
            previous_size = last_size
            last_size, last_progress_at, stalled = monitor_download_progress(
                ts_path,
                last_size,
                last_progress_at,
                download_started_at,
                now,
            )
            if outage_started_at is not None and last_size is not None and last_size > (previous_size or 0):
                if resumed_at is None:
                    resumed_at = now
                elif now - resumed_at >= RECOVERY_CONFIRM_SECONDS and recording_stream_is_live(settings, meta):
                    if pending_stall_at is not None:
                        update_flag(meta, "download_stalled", pending_stall_at)
                    update_flag(meta, "disconnect_recovered", resumed_at)
                    save_state(status="recording", message=f"Recording {meta['title']}", last_error=None)
                    outage_started_at = pending_stall_at = None
            if stalled:
                if pending_stall_at is None:
                    pending_stall_at = now
                log_event(
                    log,
                    30,
                    "live_recorder.download_stalled",
                    "Live recording output stopped growing; checking whether the stream ended",
                    recording_id=recording_id,
                    media_path=ts_path,
                    media_size=last_size or 0,
                )
                stop_download_process(proc)
                break
            if now - last_category_check_at >= POLL_INTERVAL_SECONDS:
                try:
                    stream_snapshot = fetch_stream(settings)
                except Exception as exc:
                    log_event(
                        log,
                        30,
                        "live_recorder.category_check_failed",
                        "Failed to refresh stream category while recording",
                        exc_info=True,
                        error=summarize_exception(exc),
                    )
                    stream_snapshot = None
                if stream_snapshot:
                    record_stream_category(meta, stream_snapshot)
                last_category_check_at = now
            try:
                discover_twitch_vod(settings, broadcaster_id, meta)
            except (urllib.error.HTTPError, urllib.error.URLError) as exc:
                log_event(
                    log,
                    30,
                    "live_recorder.vod_discovery_failed",
                    "Failed to discover Twitch archive while recording",
                    exc_info=True,
                    recording_id=recording_id,
                    error=summarize_exception(exc),
                )
            save_recording_meta(recording_dir, meta)
            shutdown.wait(DOWNLOAD_CHECK_INTERVAL_SECONDS)

        try:
            proc.output_handle.close()
        except OSError:
            pass
        _, stderr_lines = collect_process_output(proc)
        stderr_text = "\n".join(stderr_lines)
        if "fragment not found" in stderr_text.lower() or "404" in stderr_text.lower():
            update_flag(meta, "missing_segments_detected")
        if shutdown.is_set():
            break
        if offline_event_received or process_pending_events(meta) == "offline" or not recording_stream_is_live(settings, meta):
            break
        if outage_started_at is None:
            outage_started_at = time.time()
        if time.time() - outage_started_at > MAX_RECOVERY_SECONDS:
            if pending_stall_at is not None:
                update_flag(meta, "download_stalled", pending_stall_at)
            update_flag(meta, "stitched_from_parts")
            break
        save_state(
            status="recovering",
            message="Attempting to resume stream capture",
            current_recording_id=recording_id,
        )
        if shutdown.wait(10):
            update_flag(meta, "recorder_stopped")
            break
        if process_pending_events(meta) == "offline" or not recording_stream_is_live(settings, meta):
            break

    remuxed = remux_to_mp4(recording_dir)
    if not remuxed:
        meta["media_rel_path"] = "stream.ts"
        update_flag(meta, "finalize_remux_failed")
    meta["ended_at"] = now_iso()
    close_stream_category(meta, meta["ended_at"])
    meta["status"] = "completed"
    save_recording_meta(recording_dir, meta)
    if not shutdown.is_set():
        publish_completed_recording(recording_dir, meta)
    save_state(
        status="idle",
        enabled=True,
        current_recording_id=None,
        current_stream_id=None,
        latest_twitch_url=meta.get("latest_twitch_url"),
        message="Waiting for next stream",
        last_error=None,
    )


def main() -> None:
    configure_logging("live_recorder")
    log_event(log, 20, "live_recorder.starting", "Live recorder starting")
    last_subscription_sync = 0.0
    while not shutdown.is_set():
        try:
            retry_publication()
            settings = load_settings()
            enabled = bool(settings.get("browser_auth_token")) and not settings.get("paused")
            save_state(enabled=enabled, channel_login=CHANNEL_LOGIN)
            if not enabled:
                save_state(
                    status="disabled",
                    message="Recorder paused" if settings.get("paused") else "Configure Twitch browser authorization to enable recording",
                )
                shutdown.wait(POLL_INTERVAL_SECONDS)
                continue
            if not settings.get("client_id") or not settings.get("client_secret"):
                save_state(
                    status="error",
                    message="Missing Twitch client credentials",
                    last_error="missing_client_credentials",
                )
                shutdown.wait(POLL_INTERVAL_SECONDS)
                continue
            if not ensure_api_access_token(settings):
                save_state(
                    status="error",
                    message="Unable to generate Twitch API access token",
                    last_error="api_access_token_generation_failed",
                )
                shutdown.wait(POLL_INTERVAL_SECONDS)
                continue
            broadcaster = resolve_broadcaster(settings)
            if not broadcaster:
                save_state(
                    status="error",
                    message="Unable to resolve broadcaster",
                    last_error="broadcaster_lookup_failed",
                )
                shutdown.wait(POLL_INTERVAL_SECONDS)
                continue
            broadcaster_id = str(broadcaster.get("id", "")).strip()
            now = time.time()
            if now - last_subscription_sync >= SUBSCRIPTION_REFRESH_SECONDS:
                try:
                    subscription_health = ensure_eventsub_subscriptions(settings, broadcaster_id)
                except (OSError, ValueError):
                    subscription_health = "unavailable"
                save_state(subscription_health=subscription_health)
                last_subscription_sync = now
            stream = fetch_stream(settings)
            save_state(
                last_polled_at=now_iso(),
                status="idle" if not stream else "recording",
                message="Waiting for next stream" if not stream else "Live stream detected",
                last_error=None,
            )
            event_signal = process_pending_events(None)
            if stream or event_signal == "online":
                if not stream:
                    stream = fetch_stream(settings)
                if stream:
                    source = "eventsub+poll" if event_signal == "online" else "poll"
                    run_recording_session(settings, stream, source, broadcaster_id)
                    continue
            shutdown.wait(POLL_INTERVAL_SECONDS)
        except urllib.error.HTTPError as exc:
            save_state(
                status="error",
                last_error=f"http_{exc.code}",
                message=f"Twitch API error: {exc.code}",
            )
            log_event(
                log,
                40,
                "live_recorder.http_error",
                "Live recorder HTTP error",
                exc_info=True,
                error=summarize_exception(exc),
            )
            shutdown.wait(POLL_INTERVAL_SECONDS)
        except urllib.error.URLError as exc:
            save_state(
                status="recovering",
                last_error="network_error",
                message="Network outage while checking Twitch",
            )
            log_event(
                log,
                30,
                "live_recorder.network_error",
                "Live recorder network error",
                exc_info=True,
                error=summarize_exception(exc),
            )
            shutdown.wait(15)
        except KeyboardInterrupt:
            raise
        except Exception as exc:
            save_state(
                status="error", last_error=summarize_exception(exc), message="Recorder loop error"
            )
            log_event(
                log,
                40,
                "live_recorder.loop_error",
                "Unexpected live recorder error",
                exc_info=True,
                error=summarize_exception(exc),
            )
            shutdown.wait(15)


if __name__ == "__main__":
    signal.signal(signal.SIGINT, lambda *_: shutdown.set())
    signal.signal(signal.SIGTERM, lambda *_: shutdown.set())
    DATA.mkdir(parents=True, exist_ok=True)
    with (DATA / "worker.lock").open("a+b") as lock:
        try:
            if os.name == "nt":
                import msvcrt
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise SystemExit("A recorder is already using this state directory.")
        chat_worker = threading.Thread(
            target=process_chat_jobs, args=(shutdown, chat_wake, chat_video_ids, log_chat_failure),
            name="twitch-chat-download", daemon=True,
        )
        chat_worker.start()
        youtube_worker = threading.Thread(target=process_youtube_imports, args=(shutdown,), name="youtube-import", daemon=True)
        youtube_worker.start()
        try:
            main()
        finally:
            shutdown.set()
            chat_wake.set()
            chat_worker.join(timeout=5)
            youtube_worker.join(timeout=5)
        save_state(status="stopped", enabled=False, current_recording_id=None, current_stream_id=None,
                   message="Recorder stopped")
