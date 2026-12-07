import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { administratorNames, dataPaths } from './data-config';
import { DatabaseSync } from 'node:sqlite';

export const accountCookie = 'vault_account';
export const sessionLifetime = 30 * 24 * 60 * 60;
const dbPath = dataPaths.accountsDb;
const now = () => Math.floor(Date.now() / 1000);
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const scryptDefault = 'scrypt:32768:8:1';
const dummyPassword = scryptDefault + '$unregistered-user$' + '0'.repeat(128);

export type AccountUser = { id: string; username: string; preferred_source: string };
export type PlaybackSource = 'twitch' | 'youtube';
type WatchEntry = { vod_id: string; source: string; yt_index: string };
export type SavedProgress = WatchEntry & { current_time: number; duration: number; updated_at: number };
export type FavoriteKind = 'vod' | 'karaoke' | 'model' | 'picture';
const favoriteTables = { vod: ['favorites', 'vod_id'], karaoke: ['karaoke_favorites', 'song_folder'],
  model: ['model_favorites', 'model_slug'], picture: ['picture_favorites', 'filename'] } as const;
export type AccountOverviewData = {
  progress: (WatchEntry & { current_time: number; duration: number })[];
  history: (WatchEntry & { id: number; watched_at: number })[];
  favoriteVods: { vod_id: string }[];
  favoriteSongs: { song_folder: string }[];
  favoriteModels: { model_slug: string }[];
  favoritePictures: { filename: string }[];
  historyCount: number;
  nextProgressLimit: number | null;
  nextHistoryLimit: number | null;
};

function withDatabase<T>(work: (db: DatabaseSync) => T, readOnly = false): T {
  if (!readOnly) mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath, { readOnly });
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    if (!readOnly) db.exec(readFileSync(path.join(process.cwd(), 'app', 'account-schema.sql'), 'utf8'));
    return work(db);
  } finally {
    db.close();
  }
}

function derivePassword(password: string, salt: string, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N, r, p, maxmem: 128 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

async function verifyPassword(password: string, encoded: string) {
  const [method, salt, hash] = encoded.split('$');
  const [algorithm, n, block, parallel] = method.split(':');
  const [N, r, p] = [n, block, parallel].map(Number);
  if (algorithm !== 'scrypt' || !salt || !/^[\da-f]{128}$/i.test(hash ?? '') ||
      !Number.isInteger(N) || N < 2 || N > 65536 || (N & (N - 1)) !== 0 ||
      !Number.isInteger(r) || r < 1 || r > 8 || !Number.isInteger(p) || p < 1 || p > 4) return false;
  return timingSafeEqual(await derivePassword(password, salt, N, r, p), Buffer.from(hash, 'hex'));
}

export function validateRegistration(username: string, password: string) {
  if (!/^(?=.*[a-z])[a-z\d_]{3,24}$/i.test(username)) {
    return 'Use 3–24 letters, numbers or underscores, including at least one letter.';
  }
  return validatePassword(password);
}

export function validatePassword(password: string) {
  const length = [...password].length;
  if (length < 8 || length > 128) return 'Use a password between 8 and 128 characters.';
  return null;
}

async function encodePassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const hash = await derivePassword(password, salt, 32768, 8, 1);
  return `${scryptDefault}$${salt}$${hash.toString('hex')}`;
}

export async function authenticate(username: string, password: string) {
  const user = withDatabase(db => db.prepare('SELECT id, password_hash FROM users WHERE username = ?')
    .get(username) as { id: string; password_hash: string } | undefined);
  const valid = await verifyPassword(password, user?.password_hash ?? dummyPassword);
  if (!user || !valid) return null;
  withDatabase(db => db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now(), user.id));
  return user.id;
}

export async function register(username: string, password: string) {
  if (isAdministrator(username)) return null;
  const id = randomUUID().replaceAll('-', '');
  const hash = await encodePassword(password);
  return withDatabase(db => {
    const inserted = db.prepare(`INSERT INTO users (id, username, password_hash, created_at, last_login_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(username) DO NOTHING`)
      .run(id, username, hash, now(), now());
    return inserted.changes === 1 ? id : null;
  });
}

export function allowAccountAttempt(action: 'login' | 'register' | 'password' | 'delete', username: string) {
  const window = Math.floor(now() / 300);
  return withDatabase(db => {
    db.prepare('DELETE FROM account_attempts WHERE window < ?').run(window - 1);
    const consume = db.prepare(`INSERT INTO account_attempts (scope, key, window, attempts) VALUES (?, ?, ?, 1)
      ON CONFLICT(scope, key) DO UPDATE SET
        attempts = CASE WHEN window = excluded.window THEN attempts + 1 ELSE 1 END,
        window = excluded.window
      RETURNING attempts`);
    const account = consume.get(action, 'user:' + username.toLowerCase(), window);
    if (Number(account.attempts) > ({ login: 10, register: 3, password: 5, delete: 5 })[action]) return false;
    return Number(consume.get(action, 'all', window).attempts) <= (action === 'login' ? 120 : 30);
  });
}

export function setPlaybackSource(userId: string, source: PlaybackSource) {
  withDatabase(db => db.prepare('UPDATE users SET preferred_source = ? WHERE id = ?').run(source, userId));
}

async function checkedPasswordHash(userId: string, password: string) {
  const row = withDatabase(db => db.prepare('SELECT password_hash FROM users WHERE id = ?')
    .get(userId) as { password_hash: string } | undefined, true);
  return row && await verifyPassword(password, row.password_hash) ? row.password_hash : null;
}

export async function changeAccountPassword(userId: string, current: string, replacement: string) {
  const previous = await checkedPasswordHash(userId, current);
  if (!previous) return null;
  const hash = await encodePassword(replacement);
  const token = randomBytes(32).toString('base64url');
  return withDatabase(db => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const updated = db.prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?')
        .run(hash, userId, previous).changes === 1;
      if (updated) {
        db.prepare('DELETE FROM account_sessions WHERE user_id = ?').run(userId);
        db.prepare('INSERT INTO account_sessions VALUES (?, ?, ?)').run(hashToken(token), userId, now() + sessionLifetime);
      }
      db.exec('COMMIT');
      return updated ? token : null;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  });
}

export async function deleteAccount(userId: string, password: string) {
  const hash = await checkedPasswordHash(userId, password);
  if (!hash) return 'invalid';
  const deleted = withDatabase(db => db.prepare('DELETE FROM users WHERE id = ? AND password_hash = ?').run(userId, hash).changes === 1);
  return deleted ? 'deleted' : 'invalid';
}

export function startSession(userId: string, previous?: string) {
  const token = randomBytes(32).toString('base64url');
  withDatabase(db => {
    db.prepare('DELETE FROM account_sessions WHERE expires_at <= ? OR token_hash = ?')
      .run(now(), previous ? hashToken(previous) : '');
    db.prepare('INSERT INTO account_sessions VALUES (?, ?, ?)').run(hashToken(token), userId, now() + sessionLifetime);
  });
  return token;
}

export function endSession(token?: string) {
  if (!token || !existsSync(/* turbopackIgnore: true */ dbPath)) return;
  withDatabase(db => db.prepare('DELETE FROM account_sessions WHERE token_hash = ?').run(hashToken(token)));
}

export function currentAccount(token?: string) {
  if (!token || !/^[\w-]{43}$/.test(token) || !existsSync(/* turbopackIgnore: true */ dbPath)) return null;
  return withDatabase(db => db.prepare(`SELECT users.id, users.username, users.preferred_source
    FROM account_sessions JOIN users ON users.id = account_sessions.user_id
    WHERE token_hash = ? AND expires_at > ?`).get(hashToken(token), now()) as AccountUser | undefined, true) ?? null;
}

// Match SQLite's NOCASE comparison so config names refer to the same account as login.
const normalizeUsername = (name: string) => name.replace(/[A-Z]/g, letter => letter.toLowerCase());
const administrators = new Set(administratorNames.map(normalizeUsername));

export function isAdministrator(username: string) {
  return administrators.has(normalizeUsername(username));
}

export const accountPageSizes = { progress: 6, history: 12 };

function continueWatching(db: DatabaseSync, userId: string, limit: number, vodIds?: string[]) {
  return db.prepare(`SELECT vod_id, source, yt_index, "current_time", duration FROM (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY vod_id ORDER BY updated_at DESC) AS newest
    FROM watch_progress WHERE user_id = ?
  ) WHERE newest = 1 AND "current_time" > 0 AND (duration <= 0 OR "current_time" < MAX(duration - 30, duration * 0.95))
    AND (? IS NULL OR vod_id IN (SELECT value FROM json_each(?)))
    ORDER BY updated_at DESC, vod_id LIMIT ?`)
    .all(userId, vodIds ? 1 : null, vodIds ? JSON.stringify(vodIds) : null, limit)
    .map(row => ({ ...row })) as AccountOverviewData['progress'];
}

export function loadContinueWatching(userId: string, vodIds: string[], limit: number) {
  return vodIds.length ? withDatabase(db => continueWatching(db, userId, limit, vodIds), true) : [];
}

export function loadAccountOverview(userId: string, limits = accountPageSizes): AccountOverviewData {
  return withDatabase(db => {
    function rows<T>(sql: string, ...values: number[]) {
      return db.prepare(sql).all(userId, ...values).map(row => ({ ...row })) as T[];
    }
    const progress = continueWatching(db, userId, limits.progress + 1);
    const history = rows<AccountOverviewData['history'][number]>(`SELECT id, vod_id, source, yt_index, watched_at FROM watch_history WHERE user_id = ?
      ORDER BY watched_at DESC, id DESC LIMIT ?`, limits.history);
    const favoriteVods = rows<AccountOverviewData['favoriteVods'][number]>(
      'SELECT vod_id FROM favorites WHERE user_id = ? ORDER BY created_at DESC');
    const favoriteSongs = rows<AccountOverviewData['favoriteSongs'][number]>(
      'SELECT song_folder FROM karaoke_favorites WHERE user_id = ? ORDER BY created_at DESC');
    const favoriteModels = rows<AccountOverviewData['favoriteModels'][number]>(
      'SELECT model_slug FROM model_favorites WHERE user_id = ? ORDER BY created_at DESC');
    const favoritePictures = rows<AccountOverviewData['favoritePictures'][number]>(
      'SELECT filename FROM picture_favorites WHERE user_id = ? ORDER BY created_at DESC, rowid DESC');
    const historyCount = Number(db.prepare('SELECT COUNT(*) AS total FROM watch_history WHERE user_id = ?').get(userId).total);
    return { progress: progress.slice(0, limits.progress), history, favoriteVods, favoriteSongs, favoriteModels, favoritePictures, historyCount,
      nextProgressLimit: progress.length > limits.progress ? limits.progress + accountPageSizes.progress : null,
      nextHistoryLimit: history.length < historyCount ? limits.history + accountPageSizes.history : null };
  });
}

export function loadWatchProgress(userId: string, vodIds: string[]): SavedProgress[] {
  if (!vodIds.length) return [];
  return withDatabase(db => db.prepare(`SELECT vod_id, source, yt_index, "current_time", duration, updated_at FROM watch_progress
    WHERE user_id = ? AND vod_id IN (${vodIds.map(() => '?').join(', ')}) ORDER BY updated_at DESC`)
    .all(userId, ...vodIds).map(row => ({ ...row }) as SavedProgress), true);
}

export function removeWatchProgress(userId: string, vodId: string) {
  withDatabase(db => db.prepare('DELETE FROM watch_progress WHERE user_id = ? AND vod_id = ?').run(userId, vodId));
}

export function removeWatchHistory(userId: string, entryId?: number) {
  withDatabase(db => {
    if (entryId === undefined) db.prepare('DELETE FROM watch_history WHERE user_id = ?').run(userId);
    else db.prepare('DELETE FROM watch_history WHERE user_id = ? AND id = ?').run(userId, entryId);
  });
}

export function saveWatchActivity(userId: string, source: WatchEntry, position: number, capturedAt: number, started: boolean,
  availableRange: { start: number; end: number }, duration = 0) {
  withDatabase(db => {
    const key = [userId, source.vod_id, source.source, source.yt_index];
    db.prepare(`INSERT INTO watch_progress (user_id, vod_id, source, yt_index, "current_time", duration, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, vod_id, source, yt_index) DO UPDATE SET "current_time" = excluded."current_time", updated_at = excluded.updated_at,
        duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE watch_progress.duration END
      WHERE excluded.updated_at >= watch_progress.updated_at AND watch_progress."current_time" BETWEEN ? AND ?`)
      .run(...key, position, duration, capturedAt, availableRange.start, availableRange.end);
    if (started) db.prepare(`INSERT INTO watch_history (user_id, vod_id, source, yt_index, watched_at)
      SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (
        SELECT 1 FROM watch_history WHERE user_id = ? AND vod_id = ? AND source = ? AND yt_index = ? AND watched_at >= ?
      )`).run(...key, capturedAt, ...key, capturedAt - 30);
  });
}

export function isFavorite(userId: string, kind: FavoriteKind, id: string) {
  const [table, column] = favoriteTables[kind];
  return withDatabase(db => Boolean(db.prepare(`SELECT 1 FROM ${table} WHERE user_id = ? AND ${column} = ?`).get(userId, id)), kind !== 'picture');
}

export function setFavorite(userId: string, kind: FavoriteKind, id: string, favorite: boolean) {
  const [table, column] = favoriteTables[kind];
  withDatabase(db => {
    if (favorite) db.prepare(`INSERT OR IGNORE INTO ${table} (user_id, ${column}, created_at) VALUES (?, ?, ?)`)
      .run(userId, id, now());
    else db.prepare(`DELETE FROM ${table} WHERE user_id = ? AND ${column} = ?`).run(userId, id);
  });
}
