import { randomBytes, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dataPaths } from './data-config';

const stateFile = path.join(dataPaths.recorderStateDir, 'live_recorder_state.json');
const settingsFile = path.join(dataPaths.recorderStateDir, 'live_recorder_settings.json');
const chatJobs = path.join(dataPaths.recorderStateDir, 'twitch-chat-jobs');
const clean = (value: unknown) => typeof value === 'string' ? value.slice(0, 600) : '';
type Json = Record<string, unknown>;

async function json(file: string): Promise<Json | null> {
  try { return JSON.parse(await readFile(/* turbopackIgnore: true */ file, 'utf8')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function writeJson(file: string, data: Json) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: true });
  try { await rename(temporary, file); }
  finally { await unlink(temporary).catch(() => {}); }
}

async function twitchChatStatus(metadata: Json) {
  if (!Number.isSafeInteger(metadata.published_stream_number)) return null;
  const streamId = String(metadata.stream_id ?? '');
  if (!/^\d+$/.test(streamId)) return null;
  const file = path.join(chatJobs, streamId + '.json');
  const [job, info, request] = await Promise.all([
    json(file), stat(file).catch(() => null), stat(path.join(chatJobs, streamId + '.retry')).catch(() => null),
  ]);
  if (job?.status === 'retrying') return {
    status: 'retrying' as const, reason: clean(job.reason) || 'The previous attempt failed. Check the recorder log.',
    queued: Boolean(request),
  };
  if (job?.status === 'downloading') {
    if (info && Date.now() - info.mtimeMs < 45_000) return { status: 'downloading' as const };
    return { status: 'retrying' as const, reason: 'The worker stopped reporting download progress.', queued: Boolean(request) };
  }
  return { status: job?.status === 'done' ? 'done' as const : 'waiting' as const };
}

async function recordings(root: string) {
  const dirs = await readdir(/* turbopackIgnore: true */ root, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const entries = [];
  for (let i = 0; i < dirs.length; i += 32) {
    entries.push(...await Promise.all(dirs.slice(i, i + 32).filter(dir => dir.isDirectory()).map(async dir => {
      const directory = path.join(root, dir.name);
      const sidecar = path.join(directory, 'recording.json');
      if (!(await lstat(sidecar).catch(() => null))?.isFile()) return null;
      const metadata = await json(sidecar);
      if (!metadata || !clean(metadata.id)) return null;
      const filename = clean(metadata.media_rel_path);
      const file = filename && path.basename(filename) === filename ? filename : '';
      const media = file ? await lstat(path.join(directory, file)).catch(() => null) : null;
      const capture = await lstat(path.join(directory, 'stream.ts')).catch(() => null);
      const active = clean(metadata.status) === 'recording';
      return { directory, metadata, id: clean(metadata.id), title: clean(metadata.title) || 'Untitled stream',
        status: clean(metadata.status), startedAt: clean(metadata.started_at), endedAt: clean(metadata.ended_at),
        bytes: (active && capture?.isFile() ? capture.size : media?.isFile() ? media.size : 0),
        updatedAt: active && capture?.isFile() ? capture.mtimeMs : 0,
        publishedStream: Number.isSafeInteger(metadata.published_stream_number) ? Number(metadata.published_stream_number) : null,
        publishPending: metadata.auto_publish === true && clean(metadata.status) === 'completed'
          && !(Array.isArray(metadata.integrity_flags) && metadata.integrity_flags.includes('recorder_stopped')),
        publishError: Boolean(metadata.publish_error),
        flags: Array.isArray(metadata.integrity_flags) ? metadata.integrity_flags.map(clean) : [] };
    })));
  }
  return entries.filter(item => item !== null).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export async function recorderOverview() {
  const [state, settings, active, archived, stateInfo] = await Promise.all([
    json(stateFile), json(settingsFile), recordings(dataPaths.liveRecordingsDir), recordings(dataPaths.archivedRecordingsDir),
    stat(stateFile).catch(() => null),
  ]);
  const present = async ({ directory, metadata, updatedAt, ...item }: Awaited<ReturnType<typeof recordings>>[number]) =>
    ({ ...item, twitchChatStatus: await twitchChatStatus(metadata) });
  const [captures, archive] = await Promise.all([Promise.all(active.map(present)), Promise.all(archived.map(present))]);
  const current = active.find(item => item.id === state?.current_recording_id);
  const heartbeat = Math.max(stateInfo?.mtimeMs ?? 0, current?.updatedAt ?? 0);
  return {
    status: clean(state?.status) || 'Not running', message: clean(state?.message),
    channel: clean(state?.channel_login) || 'henyathegenius', subscription: clean(state?.subscription_health) || 'Unknown',
    lastPoll: clean(state?.last_polled_at), lastSignal: clean(state?.last_signal_at),
    heartbeat, stale: Boolean(heartbeat && Date.now() - heartbeat > 180_000),
    current: captures.find(item => item.id === current?.id) ?? null, recordings: captures, archived: archive,
    settings: { paused: settings?.paused === true, clientId: Boolean(settings?.client_id), clientSecret: Boolean(settings?.client_secret),
      browserAuth: Boolean(settings?.remote_browser_auth_token || settings?.manual_browser_auth_token || settings?.browser_auth_token) },
  };
}

export async function updateRecorderSettings(changes: Json) {
  await mkdir(dataPaths.recorderStateDir, { recursive: true, mode: 0o700 });
  const settings = await json(settingsFile) ?? {};
  for (const key of ['client_id', 'client_secret', 'manual_browser_auth_token'] as const) {
    if (typeof changes[key] === 'string' && changes[key].trim()) {
      if (key !== 'manual_browser_auth_token' && changes[key].trim() !== settings[key]) {
        settings.api_access_token = '';
        settings.api_access_token_expires_at = null;
      }
      settings[key] = changes[key].trim();
    }
  }
  if (typeof changes.paused === 'boolean') settings.paused = changes.paused;
  if (settings.remote_browser_auth_token || settings.manual_browser_auth_token) {
    settings.browser_auth_token = settings.remote_browser_auth_token || settings.manual_browser_auth_token;
  }
  settings.webhook_secret ||= randomBytes(24).toString('hex');
  settings.updated_at = new Date().toISOString();
  await writeJson(settingsFile, settings);
}

export async function recorderWebhookSecret() {
  return clean((await json(settingsFile))?.webhook_secret);
}

export async function queueRecorderEvent(id: string, type: string, payload: Json) {
  const events = path.join(dataPaths.recorderStateDir, 'live_recorder_events');
  const receipts = path.join(events, 'receipts');
  await mkdir(receipts, { recursive: true, mode: 0o700 });
  const receipt = path.join(receipts, id);
  try {
    await writeFile(receipt, '', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return;
    throw error;
  }
  try {
    await writeJson(path.join(events, id + '.json'), { id, type, payload });
  } catch (error) {
    await unlink(receipt).catch(() => {});
    throw error;
  }
  // A signed timestamp can initially be ten minutes in the future.
  const cutoff = Date.now() - 21 * 60_000;
  await Promise.allSettled((await readdir(receipts).catch(() => [])).filter(name => /^[a-f0-9]{64}$/.test(name)).map(async name => {
    const file = path.join(receipts, name);
    if ((await stat(file)).mtimeMs < cutoff) await unlink(file);
  }));
}

export async function retryRecorderChat(id: string) {
  const lists = await Promise.all([recordings(dataPaths.liveRecordingsDir), recordings(dataPaths.archivedRecordingsDir)]);
  const matches = lists.flat().filter(item => item.id === id && item.publishedStream);
  if (matches.length !== 1) return false;
  const { metadata } = matches[0];
  const chat = await twitchChatStatus(metadata);
  if (chat?.status !== 'retrying') return false;
  const request = path.join(chatJobs, String(metadata.stream_id) + '.retry');
  await mkdir(chatJobs, { recursive: true, mode: 0o700 });
  await writeFile(request, '', { mode: 0o600, flag: 'wx' }).catch(error => {
    if (error.code !== 'EEXIST') throw error;
  });
  return true;
}

export async function moveRecording(id: string, archive: boolean) {
  const from = archive ? dataPaths.liveRecordingsDir : dataPaths.archivedRecordingsDir;
  const to = archive ? dataPaths.archivedRecordingsDir : dataPaths.liveRecordingsDir;
  const matches = (await recordings(from)).filter(item => item.id === id);
  if (matches.length !== 1) return false;
  const item = matches[0];
  if (archive && (item.status === 'recording' || id === (await json(stateFile))?.current_recording_id)) return false;
  if (!archive && item.status !== 'archived') return false;
  const source = await realpath(item.directory);
  if (path.dirname(source) !== await realpath(from)) return false;
  await mkdir(to, { recursive: true });
  const target = path.join(await realpath(to), path.basename(source));
  if (await lstat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error; })) return false;
  const updated = { ...item.metadata };
  if (archive) {
    updated.archived_from_status = item.status;
    updated.status = 'archived';
    updated.archived_at = new Date().toISOString();
  } else {
    updated.status = updated.archived_from_status || 'completed';
    delete updated.archived_from_status;
    delete updated.archived_at;
  }
  await rename(source, target);
  try { await writeJson(path.join(target, 'recording.json'), updated); }
  catch (error) { await rename(target, source); throw error; }
  return true;
}
