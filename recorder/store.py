from __future__ import annotations

import os
import uuid
from datetime import datetime, timezone
from secrets import token_hex
from typing import Any
from zoneinfo import ZoneInfo

from .files import read_json_file, write_json_file
from .paths import (
    LIVE_RECORDER_EVENTS_DIR,
    LIVE_RECORDER_SETTINGS_PATH,
    LIVE_RECORDER_STATE_PATH,
    LIVE_RECORDINGS_DIR,
)

EASTERN_TZ = ZoneInfo("America/New_York")
RECORDING_META_FILENAME = "recording.json"


def eastern_now() -> datetime:
    return datetime.now(EASTERN_TZ)


def default_settings() -> dict[str, Any]:
    return {
        "manual_browser_auth_token": "",
        "remote_browser_auth_token": "",
        "browser_auth_token": "",
        "api_access_token": "",
        "api_access_token_expires_at": None,
        "paused": False,
        "client_id": "",
        "client_secret": "",
        "webhook_secret": token_hex(24),
        "updated_at": None,
    }


def load_settings() -> dict[str, Any]:
    settings = default_settings()
    raw = read_json_file(LIVE_RECORDER_SETTINGS_PATH, {})
    if isinstance(raw, dict):
        legacy_token = str(raw.get("token", "")).strip()
        manual_browser_auth_token = str(raw.get("manual_browser_auth_token", "")).strip()
        if not manual_browser_auth_token:
            manual_browser_auth_token = (
                str(raw.get("browser_auth_token", "")).strip() or legacy_token
            )
        remote_browser_auth_token = str(raw.get("remote_browser_auth_token", "")).strip()
        settings.update(
            {
                "manual_browser_auth_token": manual_browser_auth_token,
                "remote_browser_auth_token": remote_browser_auth_token,
                "browser_auth_token": remote_browser_auth_token or manual_browser_auth_token,
                "api_access_token": str(raw.get("api_access_token", "")).strip(),
                "api_access_token_expires_at": raw.get("api_access_token_expires_at"),
                "paused": raw.get("paused") is True,
                "client_id": str(raw.get("client_id", "")).strip(),
                "client_secret": str(raw.get("client_secret", "")).strip(),
                "webhook_secret": str(raw.get("webhook_secret", "")).strip()
                or settings["webhook_secret"],
                "updated_at": raw.get("updated_at"),
            }
        )
    return settings


def save_api_access_token(access_token: str, expires_at: str | None) -> dict[str, Any]:
    settings = load_settings()
    settings["api_access_token"] = str(access_token or "").strip()
    settings["api_access_token_expires_at"] = expires_at
    settings["updated_at"] = datetime.utcnow().isoformat() + "Z"
    write_json_file(LIVE_RECORDER_SETTINGS_PATH, settings, indent=2, ensure_ascii=False)
    return settings


def load_state() -> dict[str, Any]:
    state = read_json_file(LIVE_RECORDER_STATE_PATH, {})
    if not isinstance(state, dict):
        state = {}
    current_recording_id = normalize_state_identifier(state.get("current_recording_id"))
    current_stream_id = normalize_state_identifier(state.get("current_stream_id"))
    return {
        "status": str(state.get("status", "idle")).strip() or "idle",
        "message": str(state.get("message", "")).strip(),
        "enabled": bool(state.get("enabled", False)),
        "channel_login": "henyathegenius",
        "subscription_health": str(state.get("subscription_health", "unknown")).strip()
        or "unknown",
        "current_recording_id": current_recording_id,
        "current_stream_id": current_stream_id,
        "last_signal_at": state.get("last_signal_at"),
        "last_polled_at": state.get("last_polled_at"),
        "last_error": state.get("last_error"),
        "latest_twitch_url": state.get("latest_twitch_url"),
    }


def save_state(**fields: Any) -> dict[str, Any]:
    state = load_state()
    state.update(fields)
    write_json_file(LIVE_RECORDER_STATE_PATH, state, indent=2, ensure_ascii=False)
    return state


def normalize_state_identifier(value: Any) -> str | None:
    if value is None:
        return None
    clean = str(value).strip()
    if not clean or clean.lower() in {"none", "null"}:
        return None
    return clean


def queue_event(event_type: str, payload: dict[str, Any]) -> str:
    os.makedirs(LIVE_RECORDER_EVENTS_DIR, exist_ok=True)
    event_id = str(uuid.uuid4())
    write_json_file(
        os.path.join(LIVE_RECORDER_EVENTS_DIR, f"{event_id}.json"),
        {
            "id": event_id,
            "type": event_type,
            "payload": payload,
            "queued_at": datetime.utcnow().isoformat() + "Z",
        },
        indent=2,
        ensure_ascii=False,
    )
    return event_id


def consume_events() -> list[dict[str, Any]]:
    os.makedirs(LIVE_RECORDER_EVENTS_DIR, exist_ok=True)
    events: list[dict[str, Any]] = []
    for name in sorted(os.listdir(LIVE_RECORDER_EVENTS_DIR)):
        if not name.endswith(".json"):
            continue
        path = os.path.join(LIVE_RECORDER_EVENTS_DIR, name)
        data = read_json_file(path, None)
        try:
            os.remove(path)
        except OSError:
            pass
        if isinstance(data, dict):
            events.append(data)
    return events


def live_recording_meta_path(recording_dir: str) -> str:
    return os.path.join(recording_dir, RECORDING_META_FILENAME)


def recording_dir_for(recording_id: str, stream_date_eastern: str | None) -> str:
    prefix = stream_date_eastern or eastern_now().date().isoformat()
    return os.path.join(LIVE_RECORDINGS_DIR, f"{prefix} - {recording_id}")


def save_recording_meta(recording_dir: str, meta: dict[str, Any]) -> None:
    write_json_file(live_recording_meta_path(recording_dir), meta, indent=2, ensure_ascii=False)
