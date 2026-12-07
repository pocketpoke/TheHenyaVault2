import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { queueRecorderEvent, recorderWebhookSecret } from '../../../recorder-control';

export async function POST(request: Request) {
  if (!process.env.VAULT_RECORDER_PUBLIC_URL) return new Response(null, { status: 404 });
  const id = request.headers.get('Twitch-Eventsub-Message-Id') ?? '';
  const timestamp = request.headers.get('Twitch-Eventsub-Message-Timestamp') ?? '';
  const signature = request.headers.get('Twitch-Eventsub-Message-Signature') ?? '';
  const type = request.headers.get('Twitch-Eventsub-Message-Type');
  if (!id || id.length > 128 || !/^sha256=[a-f0-9]{64}$/.test(signature) || !Number.isFinite(Date.parse(timestamp))
    || Math.abs(Date.now() - Date.parse(timestamp)) > 600_000) return new Response(null, { status: 403 });
  const secret = await recorderWebhookSecret();
  if (!secret) return new Response(null, { status: 403 });
  if (!request.body) return new Response(null, { status: 400 });
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 65_536) {
        await reader.cancel().catch(() => {});
        return new Response(null, { status: 413 });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = Buffer.concat(chunks, size);
  const expected = 'sha256=' + createHmac('sha256', secret).update(id).update(timestamp).update(body).digest('hex');
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return new Response(null, { status: 403 });
  let payload;
  try { payload = JSON.parse(body.toString('utf8')); }
  catch { return new Response(null, { status: 400 }); }
  if (type === 'webhook_callback_verification' && typeof payload?.challenge === 'string') return new Response(payload.challenge);
  const event = type === 'revocation' ? 'eventsub_revocation' : type === 'notification' ? payload?.subscription?.type : null;
  if (event === 'stream.online' || event === 'stream.offline' || event === 'eventsub_revocation') {
    await queueRecorderEvent(createHash('sha256').update(id).digest('hex'), event, payload);
  }
  return new Response(null, { status: 204 });
}
