import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, realpath, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { path as bundledFfmpeg } from '@ffmpeg-installer/ffmpeg';
import { dataPaths } from '../../data-config';
import { karaokePreviewSize, karaokeVideoEmbedsEnabled } from '../../karaoke-preview';
import { mediaResponse } from '../../media-response';
import { loadKaraokeEntries } from '../../music-editor-store';

const run = promisify(execFile);
const jobs = new Map<string, Promise<void>>();
const sizeLimit = 2 * 1024 ** 2;
const cache = path.join(dataPaths.assetsDir, '.karaoke-previews');
const { width, height } = karaokePreviewSize;

function isComponent(name: string) {
  return !!name && name !== '.' && name !== '..' && !/[/\\:\x00]/.test(name);
}

async function makePreview(source: string, output: string) {
  await mkdir(cache, { recursive: true });
  const temp = path.join(cache, randomUUID() + '.mp4');
  try {
    await run(process.env.FFMPEG_PATH || bundledFfmpeg, [
      '-nostdin', '-loglevel', 'error', '-i', source, '-t', '20', '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
      '-r', '24', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
      '-b:v', '480k', '-maxrate', '600k', '-bufsize', '1200k', '-c:a', 'aac', '-b:a', '64k',
      '-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart', temp,
    ], { timeout: 60_000 });
    const { size } = await stat(temp);
    if (!size || size > sizeLimit) throw new Error('Karaoke preview exceeds size limits');
    await rename(temp, output);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

async function publicEntry(folder: string) {
  return (await loadKaraokeEntries()).find(item => item.folder === folder && !item.hidden);
}

export async function GET(request: Request, { params }: { params: Promise<{ filename: string }> }) {
  const { filename } = await params;
  const folder = filename.slice(0, -4);
  const notFound = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (!karaokeVideoEmbedsEnabled() || !filename.endsWith('.mp4') || !isComponent(folder)) return notFound();

  const entry = await publicEntry(folder);
  if (!entry?.video || !isComponent(entry.video) || !/\.mp4$/i.test(entry.video)) return notFound();
  const root = await realpath(dataPaths.karaokeDir).catch(() => null);
  if (!root) return notFound();
  const source = await realpath(path.join(root, folder, entry.video)).catch(() => null);
  if (!source || path.dirname(source) !== path.join(root, folder)) return notFound();
  const info = await stat(source).catch(() => null);
  if (!info?.isFile() || !info.size) return notFound();

  const key = createHash('sha256').update(JSON.stringify(['preview-v1', source, info.size, info.mtimeMs, info.ctimeMs])).digest('hex');
  const output = path.join(cache, key + '.mp4');
  try {
    if (!(await stat(output).catch(() => null))?.isFile()) {
      let job = jobs.get(key);
      if (!job) {
        if (jobs.size >= 2) return new Response(null, { status: 503, headers: { 'Retry-After': '5' } });
        job = makePreview(source, output).finally(() => jobs.delete(key));
        jobs.set(key, job);
      }
      await job;
      if ((await publicEntry(folder))?.video !== entry.video) return notFound();
    }
    const response = await mediaResponse(request, { path: output, type: 'video/mp4' });
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    console.error('Karaoke preview unavailable', error);
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}

export const HEAD = GET;
