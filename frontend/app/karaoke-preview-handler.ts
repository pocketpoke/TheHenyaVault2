import { createHash, randomUUID } from 'node:crypto';
import { mkdir, realpath, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { dataPaths } from './data-config';
import { karaokeVideoEmbedsEnabled } from './karaoke-preview';
import { encodeKaraokePreview } from './karaoke-preview-encoder';
import { mediaResponse } from './media-response';
import { loadKaraokeEntries } from './music-editor-store';

const jobs = new Map<string, Promise<void>>();
const cache = path.join(dataPaths.assetsDir, '.karaoke-previews');

function isComponent(name: string) {
  return !!name && name !== '.' && name !== '..' && !/[/\\:\x00]/.test(name);
}

async function makePreview(source: string, output: string) {
  await mkdir(cache, { recursive: true });
  const temp = path.join(cache, randomUUID() + '.mp4');
  try {
    await encodeKaraokePreview(source, temp);
    await rename(temp, output);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

async function publicEntry(folder: string) {
  return (await loadKaraokeEntries()).find(item => item.folder === folder && !item.hidden);
}

export async function karaokePreviewResponse(request: Request, filename: string) {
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

  const key = createHash('sha256').update(JSON.stringify(['full-v1', source, info.size, info.mtimeMs, info.ctimeMs])).digest('hex');
  const prepared = entry.preview && isComponent(entry.preview) && /\.mp4$/i.test(entry.preview)
    ? await realpath(path.join(root, folder, entry.preview)).catch(() => null) : null;
  const preparedInfo = prepared && path.dirname(prepared) === path.dirname(source)
    ? await stat(prepared).catch(() => null) : null;
  const output = prepared && preparedInfo?.isFile() && preparedInfo.size && preparedInfo.mtimeMs >= info.mtimeMs
    ? prepared : path.join(cache, key + '.mp4');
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
