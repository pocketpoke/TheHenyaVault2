import path from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
import { archive, karaoke, pictureRoot } from '../catalog';
import { dataPaths } from '../data-config';
import { mediaResponse } from '../media-response';
import { canViewVod } from '../vod-access';
import { recordingStreamNumber } from '../vod-edits';

const roots: Record<string, string> = {
  branding: dataPaths.brandingDir,
  models: dataPaths.modelsDir,
  stream: path.join(archive, 'Streams'),
  karaoke,
  pictures: pictureRoot,
};
const types: Record<string, string> = {
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
};

async function respond(request: Request) {
  const params = new URL(request.url).searchParams;
  const kind = params.get('kind') ?? '';
  let file = params.get('path') ?? '';
  const root = Object.hasOwn(roots, kind) ? roots[kind] : null;
  if (kind === 'stream') file = file.replace(/^Streams\//, '');
  if (kind === 'stream' && !await canViewVod(recordingStreamNumber('Streams/' + file))) return new Response(null, { status: 404 });
  const extension = path.extname(file).toLowerCase();
  const mediaType = kind === 'karaoke' ? ({ '.mp4': 'video/mp4', '.m4a': 'audio/mp4' } as Record<string, string>)[extension] : undefined;
  const type = mediaType ?? types[extension];
  if (!root || !type || file.includes('\\') || file.split('/').some(part => !part || part === '..' || part === '.')) {
    return new Response(null, { status: 404 });
  }
  try {
    const [base, target] = await Promise.all([realpath(root), realpath(path.join(root, file))]);
    if (!target.startsWith(base + path.sep)) return new Response(null, { status: 404 });
    const streamRoot = kind === 'stream' ? base : await realpath(/* turbopackIgnore: true */ roots.stream).catch(() => null);
    if (streamRoot) {
      const relative = path.relative(streamRoot, target);
      if (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)) {
        if (kind !== 'stream' || !await canViewVod(recordingStreamNumber('Streams/' + relative.split(path.sep).join('/')))) {
          return new Response(null, { status: 404 });
        }
      }
    }
    if (mediaType) {
      const filename = encodeURIComponent(path.basename(target)).replace(/['()*]/g, character =>
        '%' + character.charCodeAt(0).toString(16));
      const disposition = params.get('download') === '1' ? "attachment; filename*=UTF-8''" + filename : undefined;
      return await mediaResponse(request, { path: target, type: mediaType }, disposition);
    }
    const cache = kind === 'stream' ? 'no-store' : 'private, max-age=3600';
    if (request.method === 'HEAD') return new Response(null, { headers: { 'Content-Type': type, 'Cache-Control': cache } });
    const bytes = await readFile(target);
    return new Response(new Uint8Array(bytes), {
      headers: { 'Content-Type': type, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

export const GET = respond;
export const HEAD = respond;
