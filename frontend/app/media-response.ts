import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';

function byteRange(value: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = !match[1] || !match[2] ? size - 1 : Math.min(size - 1, Number(match[2]));
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return null;
  return { start, end };
}

export async function mediaResponse(request: Request, file: { path: string; type: string }, disposition?: string) {
  const { size } = await stat(file.path);
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Content-Type': file.type,
    'Cache-Control': 'private, max-age=3600',
  });
  if (disposition) headers.set('Content-Disposition', disposition);
  const range = request.headers.get('range');
  const bounds = range ? byteRange(range, size) : { start: 0, end: size - 1 };
  if (!bounds) {
    headers.set('Content-Range', 'bytes */' + size);
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = bounds;
  headers.set('Content-Length', String(end - start + 1));
  if (range) headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  const body = request.method === 'HEAD' ? null :
    Readable.toWeb(createReadStream(file.path, { start, end })) as ReadableStream<Uint8Array>;
  return new Response(body, { status: range ? 206 : 200, headers });
}
