import { NextRequest, NextResponse } from 'next/server';
import { accountCookie, allowAccountAttempt, authenticate, changeAccountPassword, deleteAccount, endSession, register,
  currentAccount, isFavorite, removeWatchHistory, removeWatchProgress, saveWatchActivity, sessionLifetime, setFavorite, startSession,
  isAdministrator, setPlaybackSource, validatePassword, validateRegistration, type FavoriteKind } from '../../../accounts';
import { loadCatalog, loadPictures, loadRecordingSource } from '../../../catalog';
import { isSamplePlatform, taggedSampleDuration } from '../../../sample-files';
import { canViewVod } from '../../../vod-access';
import { recordingStreamNumber } from '../../../vod-edits';
import { archiveLiveVideo, archiveVideoDuration } from '../../../archive-live';
import { sampleMode } from '../../../sample-mode';

function respond(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function favoriteKind(value: unknown): value is FavoriteKind {
  return value === 'vod' || value === 'karaoke' || value === 'model' || value === 'picture';
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  if ((await params).action !== 'favorite') return respond({ error: 'Account action not found.' }, 404);
  const viewer = currentAccount(request.cookies.get(accountCookie)?.value);
  if (!viewer) return respond({ error: 'Sign in to save favorites.' }, 401);
  const kind = request.nextUrl.searchParams.get('kind');
  const id = request.nextUrl.searchParams.get('id');
  if (!favoriteKind(kind) || !id || id.length > 512) return respond({ error: 'Invalid favorite.' }, 400);
  return respond({ favorite: isFavorite(viewer.id, kind, id) });
}

async function saveActivity(action: string, request: NextRequest, token?: string) {
  const viewer = currentAccount(token);
  if (!viewer) return respond({ error: 'Sign in to save activity.' }, 401);
  const data = await request.json().catch(() => null);
  if (action === 'remove-progress') {
    if (typeof data?.vodId !== 'string' || !data.vodId || data.vodId.length > 160) return respond({ error: 'Invalid VOD.' }, 400);
    removeWatchProgress(viewer.id, data.vodId);
    return respond({ ok: true });
  }
  if (action === 'remove-history' || action === 'clear-history') {
    if (action === 'remove-history' && (!Number.isSafeInteger(data?.entryId) || data.entryId < 1)) {
      return respond({ error: 'Invalid history entry.' }, 400);
    }
    removeWatchHistory(viewer.id, action === 'remove-history' ? data.entryId : undefined);
    return respond({ ok: true });
  }
  if (action === 'favorite') {
    if (!favoriteKind(data?.kind) || typeof data.id !== 'string' || !data.id || data.id.length > 512 || typeof data.favorite !== 'boolean') {
      return respond({ error: 'Invalid favorite.' }, 400);
    }
    if (data.favorite) {
      let exists;
      if (data.kind === 'picture') exists = (await loadPictures([data.id])).length > 0;
      else {
        const catalog = await loadCatalog();
        exists = data.kind === 'vod' ? catalog.streams.some(stream => stream.recordings.some(item => item.vodId === data.id)) :
          data.kind === 'karaoke' ? catalog.songs.some(song => song.folder === data.id) : catalog.models.some(model => model.slug === data.id);
      }
      if (!exists) return respond({ error: 'This item is unavailable.' }, 404);
    }
    setFavorite(viewer.id, data.kind, data.id, data.favorite);
    return respond({ favorite: data.favorite });
  }

  if (typeof data?.recording !== 'string' || data.recording.length > 160 || !Number.isFinite(data.position) || data.position < 0) {
    return respond({ error: 'Invalid playback progress.' }, 400);
  }
  if (!await canViewVod(recordingStreamNumber(data.recording))) return respond({ error: 'Recording unavailable.' }, 404);
  const recording = await loadRecordingSource(data.recording);
  const platform = recording?.platform.toLowerCase();
  if (!recording || !isSamplePlatform(platform)) return respond({ error: 'Recording unavailable.' }, 404);
  const sample = sampleMode && data.sample === true && recording.part === null && recording.eventFolder.startsWith('813 - ');
  const video = sample ? null : await archiveLiveVideo(data.recording);
  const duration = sample ? await taggedSampleDuration(platform)
    : video ? await archiveVideoDuration(video, recording.source.duration_seconds) : 0;
  if (!(duration > 0)) return respond({ error: 'Playback is unavailable for this recording.' }, 404);
  const offset = sample ? 600 : 0;
  const position = Math.min(data.position, duration);
  const nowSeconds = Date.now() / 1000;
  const capturedAt = Number.isFinite(data.capturedAt) ? Math.min(nowSeconds, Math.max(nowSeconds - 120, data.capturedAt / 1000)) : nowSeconds;
  saveWatchActivity(viewer.id, { vod_id: recording.source.vod_id, source: platform, yt_index: recording.youtubeIndex },
    Math.floor(offset + position), capturedAt, data.started === true, { start: offset, end: offset + duration }, sample ? 0 : Math.ceil(duration));
  return respond({ ok: true });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const host = request.headers.get('host');
  const origin = process.env.VAULT_ORIGIN || (host ? request.nextUrl.protocol + '//' + host : request.nextUrl.origin);
  if (request.headers.get('origin') !== origin) return respond({ error: 'Invalid request origin.' }, 403);
  const cookieOptions = { httpOnly: true, sameSite: 'lax' as const, secure: origin.startsWith('https:'), path: '/' };
  const previous = request.cookies.get(accountCookie)?.value;
  if (['favorite', 'watch', 'remove-progress', 'remove-history', 'clear-history'].includes(action)) {
    return saveActivity(action, request, previous);
  }
  if (action === 'playback-source' || action === 'password' || action === 'delete') {
    const viewer = currentAccount(previous);
    if (!viewer) return respond({ error: 'Sign in to manage your account.' }, 401);
    const data = await request.json().catch(() => null);
    if (action === 'playback-source') {
      if (data?.source !== 'twitch' && data?.source !== 'youtube') return respond({ error: 'Choose Twitch or YouTube.' }, 400);
      setPlaybackSource(viewer.id, data.source);
      return respond({ ok: true });
    }
    if (typeof data?.currentPassword !== 'string' || !data.currentPassword || [...data.currentPassword].length > 128) {
      return respond({ error: 'Enter your current password.' }, 400);
    }
    if (action === 'password') {
      if (typeof data.newPassword !== 'string') return respond({ error: 'Enter a new password.' }, 400);
      const error = validatePassword(data.newPassword);
      if (error) return respond({ error }, 400);
      if (data.newPassword !== data.confirmation) return respond({ error: 'New passwords do not match.' }, 400);
    } else if (data.confirmed !== true) return respond({ error: 'Confirm whether you want to delete your account.' }, 400);
    if (!allowAccountAttempt(action, viewer.username)) return respond({ error: 'Too many attempts. Try again in a few minutes.' }, 429);

    const response = respond({ ok: true });
    if (action === 'password') {
      const token = await changeAccountPassword(viewer.id, data.currentPassword, data.newPassword);
      if (!token) return respond({ error: 'Current password is incorrect.' }, 403);
      response.cookies.set(accountCookie, token, { ...cookieOptions, maxAge: sessionLifetime });
    } else {
      if (isAdministrator(viewer.username)) return respond({ error: 'Remove this account from the administrator config before deleting it.' }, 409);
      const result = await deleteAccount(viewer.id, data.currentPassword);
      if (result === 'invalid') return respond({ error: 'Current password is incorrect.' }, 403);
      response.cookies.set(accountCookie, '', { ...cookieOptions, maxAge: 0 });
    }
    return response;
  }
  if (action === 'logout') {
    endSession(previous);
    const response = respond({ ok: true });
    response.cookies.set(accountCookie, '', { ...cookieOptions, maxAge: 0 });
    return response;
  }
  if (action !== 'login' && action !== 'register') return respond({ error: 'Account action not found.' }, 404);
  const fields = await request.json().catch(() => null);
  if (typeof fields?.username !== 'string' || typeof fields?.password !== 'string') {
    return respond({ error: 'Enter a username and password.' }, 400);
  }
  const username = fields.username.trim();
  const password = fields.password;
  if (!username || username.length > 24 || !password || [...password].length > 128) {
    return respond({ error: 'Enter a valid username and password.' }, 400);
  }
  if (!allowAccountAttempt(action, username)) return respond({ error: 'Too many attempts. Try again in a few minutes.' }, 429);
  if (action === 'register') {
    const error = validateRegistration(username, password);
    if (error) return respond({ error }, 400);
    if (password !== fields.confirmation) return respond({ error: 'Passwords do not match.' }, 400);
  }
  const userId = await (action === 'register' ? register(username, password) : authenticate(username, password));
  if (!userId) return action === 'register'
    ? respond({ error: 'That username is already taken.' }, 409)
    : respond({ error: 'Invalid username or password.' }, 401);
  const token = startSession(userId, previous);
  const response = respond({ ok: true });
  response.cookies.set(accountCookie, token, { ...cookieOptions, maxAge: sessionLifetime });
  return response;
}
