PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS global_headpats (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    total INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO global_headpats (id, total) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS global_headpat_events (event_id TEXT PRIMARY KEY, created_at REAL NOT NULL);
CREATE INDEX IF NOT EXISTS idx_global_headpat_events_created ON global_headpat_events(created_at);

CREATE TABLE IF NOT EXISTS pet_sessions (
    session_id TEXT PRIMARY KEY,
    user_id TEXT UNIQUE,
    iq INTEGER NOT NULL DEFAULT 0,
    manual_clicks INTEGER NOT NULL DEFAULT 0,
    last_accrued_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS pet_recovery_codes (
    code_hash TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES pet_sessions(session_id) ON DELETE CASCADE,
    created_at REAL NOT NULL,
    used_at REAL
);

CREATE TABLE IF NOT EXISTS pet_upgrades (
    session_id TEXT NOT NULL REFERENCES pet_sessions(session_id) ON DELETE CASCADE,
    upgrade_id TEXT NOT NULL,
    owned INTEGER NOT NULL DEFAULT 0 CHECK (owned >= 0),
    PRIMARY KEY (session_id, upgrade_id)
);

CREATE TABLE IF NOT EXISTS pet_special_upgrades (
    session_id TEXT NOT NULL REFERENCES pet_sessions(session_id) ON DELETE CASCADE,
    upgrade_id TEXT NOT NULL,
    purchased_at REAL NOT NULL,
    PRIMARY KEY (session_id, upgrade_id)
);

CREATE TABLE IF NOT EXISTS pet_effects (
    session_id TEXT NOT NULL REFERENCES pet_sessions(session_id) ON DELETE CASCADE,
    effect_id TEXT NOT NULL,
    next_trigger_at REAL NOT NULL,
    active_until REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, effect_id)
);

CREATE TABLE IF NOT EXISTS pet_request_limits (
    session_id TEXT NOT NULL,
    action TEXT NOT NULL,
    window INTEGER NOT NULL,
    attempts INTEGER NOT NULL,
    PRIMARY KEY (session_id, action)
);

PRAGMA user_version = 1;
