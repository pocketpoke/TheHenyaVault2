import json
import os
from pathlib import Path

FRONTEND = Path(__file__).resolve().parents[1] / "frontend"
CONFIG = Path(os.environ.get("VAULT_DATA_CONFIG", FRONTEND / "vault-data.json")).resolve()
VALUES = json.loads(CONFIG.read_text(encoding="utf-8-sig")) if CONFIG.exists() else {}


def location(key, env, fallback):
    if os.environ.get(env):
        return Path(os.environ[env]).resolve()
    if VALUES.get(key):
        return (CONFIG.parent / VALUES[key]).resolve()
    return fallback.resolve()


ARCHIVE = location("archiveDir", "VAULT_ARCHIVE_DIR", FRONTEND / "../ghost-filesystem")
DATA = location("recorderStateDir", "VAULT_RECORDER_STATE_DIR", FRONTEND / ".recorder-data")
LIVE_RECORDINGS_DIR = str(location("liveRecordingsDir", "VAULT_LIVE_RECORDINGS_DIR", ARCHIVE / "Live Recordings"))
LIVE_RECORDER_SETTINGS_PATH = str(DATA / "live_recorder_settings.json")
LIVE_RECORDER_STATE_PATH = str(DATA / "live_recorder_state.json")
LIVE_RECORDER_EVENTS_DIR = str(DATA / "live_recorder_events")
os.environ.setdefault("LOG_DIR", str(DATA / "logs"))
