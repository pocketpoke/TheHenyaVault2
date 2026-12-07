import contextvars
import json
import logging
import logging.handlers
import os
import sys
import traceback
import uuid
from collections import deque
from datetime import datetime, timezone

_request_id_var = contextvars.ContextVar("request_id", default=None)
_task_id_var = contextvars.ContextVar("task_id", default=None)
_event_var = contextvars.ContextVar("event_name", default=None)
_service_var = contextvars.ContextVar("service_name", default="app")

_CONFIGURED = False

DEFAULT_LOG_LEVEL = "INFO"
DEFAULT_LOG_FORMAT = "json"
DEFAULT_LOG_DIR = os.path.join(os.getcwd(), "data", "logs")
DEFAULT_LOG_FILE_MAX_BYTES = 5 * 1024 * 1024
DEFAULT_LOG_FILE_BACKUP_COUNT = 5

SENSITIVE_KEYS = {
    "admin_pass",
    "authorization",
    "cookie",
    "cookies",
    "csrf",
    "csrf_token",
    "password",
    "secret",
    "session",
    "token",
    "x-csrf-token",
}


def _utc_now_iso():
    return datetime.now(timezone.utc).isoformat()


def _normalize_level(value):
    text = str(value or DEFAULT_LOG_LEVEL).strip().upper()
    return getattr(logging, text, logging.INFO)


def _normalize_bool(value, default=False):
    if value is None:
        return default
    return str(value).strip().lower() in ("1", "true", "yes", "on")


def redact_value(value, max_length=300):
    if value is None:
        return None
    if isinstance(value, (int, float, bool)):
        return value
    if isinstance(value, dict):
        return {
            str(key): redact_mapping_value(key, item, max_length=max_length)
            for key, item in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [redact_value(item, max_length=max_length) for item in value[:20]]
    text = str(value)
    if len(text) > max_length:
        return text[: max_length - 3] + "..."
    return text


def redact_mapping_value(key, value, max_length=300):
    if str(key).strip().lower() in SENSITIVE_KEYS:
        return "[REDACTED]"
    return redact_value(value, max_length=max_length)


class ContextFilter(logging.Filter):
    def filter(self, record):
        record.request_id = getattr(record, "request_id", None) or _request_id_var.get()
        record.task_id = getattr(record, "task_id", None) or _task_id_var.get()
        record.event = getattr(record, "event", None) or _event_var.get()
        record.service = getattr(record, "service", None) or _service_var.get()
        return True


class JsonFormatter(logging.Formatter):
    def format(self, record):
        payload = {
            "timestamp": _utc_now_iso(),
            "level": record.levelname,
            "logger": record.name,
            "service": getattr(record, "service", None),
            "event": getattr(record, "event", None),
            "message": record.getMessage(),
            "request_id": getattr(record, "request_id", None),
            "task_id": getattr(record, "task_id", None),
        }
        for key in ("method", "path", "status_code", "duration_ms", "remote_addr", "component"):
            value = getattr(record, key, None)
            if value is not None:
                payload[key] = value
        extra_fields = getattr(record, "extra_fields", None)
        if isinstance(extra_fields, dict):
            for key, value in extra_fields.items():
                if value is not None:
                    payload[key] = redact_mapping_value(key, value)
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False, sort_keys=True)


def configure_logging(service_name="app"):
    global _CONFIGURED
    if _CONFIGURED:
        return
    _service_var.set(service_name)

    level = _normalize_level(os.environ.get("LOG_LEVEL"))
    log_format = str(os.environ.get("LOG_FORMAT", DEFAULT_LOG_FORMAT)).strip().lower()
    log_dir = os.environ.get("LOG_DIR", DEFAULT_LOG_DIR)
    file_max_bytes = int(os.environ.get("LOG_FILE_MAX_BYTES", DEFAULT_LOG_FILE_MAX_BYTES))
    backup_count = int(os.environ.get("LOG_FILE_BACKUP_COUNT", DEFAULT_LOG_FILE_BACKUP_COUNT))
    disable_file_logs = _normalize_bool(os.environ.get("LOG_DISABLE_FILE"), default=False)

    root = logging.getLogger()
    root.setLevel(level)
    root.handlers.clear()

    formatter = (
        JsonFormatter()
        if log_format == "json"
        else logging.Formatter(
            "%(asctime)s %(levelname)s %(service)s %(name)s %(event)s %(message)s"
        )
    )
    context_filter = ContextFilter()

    stream_handler = logging.StreamHandler(sys.stdout)
    stream_handler.setFormatter(formatter)
    stream_handler.addFilter(context_filter)
    root.addHandler(stream_handler)

    if not disable_file_logs:
        os.makedirs(log_dir, exist_ok=True)
        file_path = os.path.join(log_dir, f"{service_name}.log")
        file_handler = logging.handlers.RotatingFileHandler(
            file_path,
            maxBytes=file_max_bytes,
            backupCount=backup_count,
            encoding="utf-8",
        )
        file_handler.setFormatter(formatter)
        file_handler.addFilter(context_filter)
        root.addHandler(file_handler)

    _CONFIGURED = True


def get_logger(name):
    return logging.getLogger(name)


def get_log_dir():
    return os.environ.get("LOG_DIR", DEFAULT_LOG_DIR)


def list_log_files():
    log_dir = get_log_dir()
    try:
        entries = os.listdir(log_dir)
    except OSError:
        return []
    files = []
    for name in sorted(entries):
        if not name.endswith(".log"):
            continue
        full_path = os.path.join(log_dir, name)
        if not os.path.isfile(full_path):
            continue
        service = name[:-4]
        try:
            stat = os.stat(full_path)
            size = stat.st_size
            modified_at = datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat()
        except OSError:
            size = 0
            modified_at = None
        files.append(
            {
                "service": service,
                "file": name,
                "path": full_path,
                "size": size,
                "modified_at": modified_at,
            }
        )
    return files


def parse_log_line(line):
    text = line.strip()
    if not text:
        return None
    try:
        payload = json.loads(text)
    except json.JSONDecodeError:
        return {"message": text, "raw": text, "level": "INFO", "event": None, "timestamp": None}
    payload["raw"] = text
    return payload


def read_log_entries(service=None, limit=100, max_scan=4000):
    log_files = list_log_files()
    selected = None
    if service:
        for info in log_files:
            if info["service"] == service:
                selected = info
                break
    elif log_files:
        selected = max(
            log_files,
            key=lambda info: (
                info.get("modified_at") or "",
                info.get("file") or "",
            ),
        )
    if not selected:
        return {"files": log_files, "selected": None, "entries": []}

    buffer = deque(maxlen=max_scan)
    try:
        with open(selected["path"], "r", encoding="utf-8", errors="replace") as handle:
            for line in handle:
                buffer.append(line)
    except OSError:
        return {"files": log_files, "selected": selected, "entries": []}

    entries = []
    for line in reversed(buffer):
        parsed = parse_log_line(line)
        if parsed is None:
            continue
        entries.append(parsed)
        if len(entries) >= limit:
            break
    return {"files": log_files, "selected": selected, "entries": entries}


def generate_request_id():
    return uuid.uuid4().hex


def get_request_id():
    return _request_id_var.get()


def set_request_id(value):
    _request_id_var.set(value)


def clear_request_id():
    _request_id_var.set(None)


def clear_task_id():
    _task_id_var.set(None)


def clear_event_name():
    _event_var.set(None)


def bind_context(*, request_id=None, task_id=None, event=None):
    if request_id is not None:
        _request_id_var.set(request_id)
    if task_id is not None:
        _task_id_var.set(task_id)
    if event is not None:
        _event_var.set(event)


def clear_context():
    clear_request_id()
    clear_task_id()
    clear_event_name()


def log_event(logger, level, event, message, exc_info=False, **fields):
    extra = {"event": event, "extra_fields": fields}
    if "request_id" in fields:
        extra["request_id"] = fields["request_id"]
    if "task_id" in fields:
        extra["task_id"] = fields["task_id"]
    logger.log(level, message, extra=extra, exc_info=exc_info)


def summarize_exception(exc):
    return "".join(traceback.format_exception_only(type(exc), exc)).strip()
