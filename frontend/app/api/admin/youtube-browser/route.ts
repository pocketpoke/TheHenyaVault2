import { request as socketRequest } from 'node:http';
import type { NextRequest } from 'next/server';
import { administratorMutation } from '../../../vod-access';

const socketPath = '/run/vault-youtube/browser.sock';
const actions = new Set(['status', 'start', 'frame', 'click', 'scroll', 'key', 'text', 'save', 'close', 'clear']);
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export async function POST(request: NextRequest) {
  const viewer = await administratorMutation(request);
  if (!viewer) return Response.json({ error: 'Administrator access is required.' }, { status: 403, headers });

  const raw = await request.text();
  let input;
  try { input = raw.length <= 4096 ? JSON.parse(raw) : null; } catch { input = null; }
  if (!actions.has(input?.action)) return Response.json({ error: 'Invalid browser action.' }, { status: 400, headers });

  const body = JSON.stringify({
    owner: viewer.id, action: input.action, x: input.x, y: input.y, delta: input.delta, key: input.key, text: input.text,
  });
  try {
    return await new Promise<Response>((resolve, reject) => {
      const job = socketRequest({ socketPath, path: '/', method: 'POST', headers: {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
      } }, response => {
        const chunks: Buffer[] = [];
        let length = 0;
        response.on('data', (chunk: Buffer) => {
          length += chunk.length;
          if (length > 2_000_000) response.destroy(new Error('Response too large'));
          else chunks.push(chunk);
        });
        response.on('error', reject);
        response.on('end', () => resolve(new Response(new Uint8Array(Buffer.concat(chunks)), {
          status: response.statusCode ?? 502,
          headers: { ...headers, 'Content-Type': response.headers['content-type'] === 'image/jpeg' ? 'image/jpeg' : 'application/json' },
        })));
      });
      job.on('error', reject);
      job.setTimeout(18_000, () => job.destroy(new Error('Browser timed out')));
      job.end(body);
    });
  } catch {
    return Response.json({ error: 'The YouTube sign-in browser is unavailable.' }, { status: 503, headers });
  }
}
