import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import type { NextApiRequest, NextApiResponse } from 'next';
import { karaokePreviewResponse } from '../../../app/karaoke-preview-handler';

// App Router strips Content-Length from streamed responses, including byte ranges.
export const config = { api: { responseLimit: false, bodyParser: false } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end();
  }
  const { filename } = req.query;
  if (typeof filename !== 'string') return res.status(404).end();

  const range = req.headers.range;
  const request = new Request('http://localhost', { method: req.method, headers: range ? { range } : undefined });
  const response = await karaokePreviewResponse(request, filename);
  res.statusCode = response.status;
  response.headers.forEach((value, name) => res.setHeader(name, value));
  if (!response.body) return res.end();
  await pipeline(Readable.fromWeb(response.body as ReadableStream<Uint8Array>), res).catch(error => {
    if (!res.destroyed) throw error;
  });
}
