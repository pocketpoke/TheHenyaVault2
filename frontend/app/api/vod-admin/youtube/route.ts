import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { NextRequest } from 'next/server';
import sharp from 'sharp';
import { loadRecordingSource } from '../../../catalog';
import { dataPaths } from '../../../data-config';
import { administratorMutation, vodAdministrator } from '../../../vod-access';
import { recordingStreamNumber } from '../../../vod-edits';

const jobs = path.join(dataPaths.recorderStateDir, 'youtube-imports');
const reply = (data: object, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const denied = () => reply({ error: 'Administrator access is required.' }, 403);

function videoId(value: unknown) {
  if (typeof value !== 'string' || value.length > 500) return null;
  const url = URL.parse(value.trim());
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  let id: string | null = null;
  if (url.hostname === 'youtu.be') id = /^\/([\w-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
  if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) {
    id = url.pathname === '/watch' ? url.searchParams.get('v') : /^\/(?:live|shorts)\/([\w-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

async function jobFor(number: number) {
  return readFile(path.join(jobs, `${number}.json`), 'utf8').then(raw => JSON.parse(raw)).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

export async function GET(request: NextRequest) {
  if (!await vodAdministrator()) return denied();
  const thumbnail = request.nextUrl.searchParams.get('thumbnail');
  if (thumbnail !== null) {
    const id = videoId(thumbnail);
    if (!id) return reply({ error: 'Paste a valid YouTube video link.' }, 400);
    for (const size of ['maxresdefault', 'hqdefault']) {
      try {
        const response = await fetch(`https://i.ytimg.com/vi/${id}/${size}.jpg`, {
          redirect: 'error', signal: AbortSignal.timeout(8000), cache: 'no-store',
        });
        if (!response.ok) continue;
        const image = sharp(Buffer.from(await response.arrayBuffer()), { limitInputPixels: 24_000_000 });
        const metadata = await image.metadata();
        if (!metadata.width || metadata.width < 320) continue;
        const bytes = await image.resize({ width: 1280, height: 720, fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
        return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'no-store' } });
      } catch {
        // Try the next available thumbnail size.
      }
    }
    return reply({ error: 'YouTube did not provide a thumbnail for that video.' }, 404);
  }
  const number = Number(request.nextUrl.searchParams.get('stream'));
  if (!Number.isSafeInteger(number) || number < 1) return reply({ error: 'Invalid stream.' }, 400);
  return reply({ job: await jobFor(number) });
}

export async function POST(request: NextRequest) {
  if (!await administratorMutation(request)) return denied();
  if (Number(request.headers.get('content-length')) > 4096) return reply({ error: 'Import request is too large.' }, 413);
  const body = await request.json().catch(() => null);
  const action = body?.action;
  const controlsRetry = action === 'retry' || action === 'cancel' || action === 'approve';
  const id = controlsRetry ? null : videoId(body?.url);
  if (!controlsRetry && !id) return reply({ error: 'Paste an HTTPS link to a single YouTube video.' }, 400);
  const recording = typeof body?.recording === 'string' ? body.recording : '';
  const number = controlsRetry ? body.stream : recordingStreamNumber(recording);
  if (!Number.isSafeInteger(number) || number < 1) return reply({ error: 'Invalid stream.' }, 400);
  const source = controlsRetry ? null : await loadRecordingSource(recording);
  if (!controlsRetry && source?.platform !== 'Twitch') return reply({ error: 'Select the matching Twitch recording or part first.' }, 400);
  const part = controlsRetry ? null : body.part === undefined ? source?.part ?? null : body.part;
  if (part !== null && (typeof part !== 'number' || !Number.isInteger(part) || part < 1 || part > 9999)) {
    return reply({ error: 'Enter a YouTube part number between 1 and 9999, or leave it blank.' }, 400);
  }

  await mkdir(jobs, { recursive: true });
  const lockPath = path.join(jobs, `${number}.lock`);
  const temporary = path.join(jobs, `${number}-${randomUUID()}.tmp`);
  const lock = await open(lockPath, 'wx').catch(error => {
    if (error.code === 'EEXIST') return null;
    throw error;
  });
  if (!lock) return reply({ error: 'Another import request is being submitted.' }, 409);
  try {
    const existing = await jobFor(number);
    if (action === 'approve' && (existing?.status !== 'awaiting_approval' || !existing.preview || body.updatedAt !== existing.updatedAt)) {
      return reply({ error: 'The format preview changed. Review the latest resolution before approving.' }, 409);
    }
    if (action === 'retry' && existing?.status !== 'retrying') {
      return reply({ error: 'There is no scheduled retry.' }, 409);
    }
    if (action === 'cancel' && !['queued', 'retrying', 'awaiting_approval'].includes(existing?.status)) {
      return reply({ error: 'There is no pending import to cancel.' }, 409);
    }
    if (!controlsRetry && ['queued', 'downloading', 'retrying', 'awaiting_approval'].includes(existing?.status)) {
      return reply({ error: 'This stream already has an import in progress.' }, 409);
    }
    if (existing?.status === 'done' && existing.chatStatus === 'attached' && existing.recording === recording &&
      existing.videoId === id && existing.part === part) return reply({ job: existing });
    const updatedAt = new Date().toISOString();
    const job = controlsRetry
      ? { ...existing, status: action === 'cancel' ? 'cancelled' : 'queued', nextRetryAt: null, updatedAt,
        ...(action === 'approve' ? { approvedFormat: existing.preview } : {}) }
      : { recording, videoId: id, part, status: 'queued', updatedAt };
    await writeFile(temporary, JSON.stringify(job), { flag: 'wx', mode: 0o600 });
    await rename(temporary, path.join(jobs, `${number}.json`));
    return reply({ job }, 202);
  } finally {
    await lock.close();
    await Promise.all([unlink(temporary).catch(() => {}), unlink(lockPath)]);
  }
}
