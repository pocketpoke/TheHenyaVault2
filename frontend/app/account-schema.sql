PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  preferred_source TEXT NOT NULL DEFAULT 'twitch',
  created_at REAL NOT NULL,
  last_login_at REAL
);

CREATE TABLE IF NOT EXISTS watch_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vod_id TEXT NOT NULL,
  current_time INTEGER NOT NULL,
  duration INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'twitch',
  yt_index TEXT NOT NULL DEFAULT '',
  updated_at REAL NOT NULL,
  PRIMARY KEY (user_id, vod_id, source, yt_index)
);

DROP TRIGGER IF EXISTS keep_last_administrator;

CREATE TABLE IF NOT EXISTS watch_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vod_id TEXT NOT NULL,
  watched_at REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'twitch',
  yt_index TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vod_id TEXT NOT NULL,
  created_at REAL NOT NULL,
  PRIMARY KEY (user_id, vod_id)
);

CREATE TABLE IF NOT EXISTS karaoke_favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  song_folder TEXT NOT NULL,
  created_at REAL NOT NULL,
  PRIMARY KEY (user_id, song_folder)
);

CREATE TABLE IF NOT EXISTS model_favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  model_slug TEXT NOT NULL,
  created_at REAL NOT NULL,
  PRIMARY KEY (user_id, model_slug)
);

CREATE TABLE IF NOT EXISTS picture_favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  created_at REAL NOT NULL,
  PRIMARY KEY (user_id, filename)
);

CREATE INDEX IF NOT EXISTS watch_history_user_time ON watch_history(user_id, watched_at DESC);

CREATE TABLE IF NOT EXISTS account_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS account_attempts (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  window INTEGER NOT NULL,
  attempts INTEGER NOT NULL,
  PRIMARY KEY (scope, key)
);
