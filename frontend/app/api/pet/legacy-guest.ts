import { createHmac, timingSafeEqual } from 'node:crypto';
import { inflateSync } from 'node:zlib';

const maxAgeSeconds = 31 * 24 * 60 * 60;

export function legacyGuestId(cookie: string | undefined, secret: string | undefined) {
  if (!secret || !cookie || cookie.length > 4096) return undefined;
  const parts = /^(\.?[\w-]+)\.([\w-]{1,8})\.([\w-]{27})$/.exec(cookie);
  if (!parts) return undefined;
  const [, payload, timestamp, signature] = parts;

  // Flask uses itsdangerous' timed URL-safe serializer with HMAC key derivation.
  const key = createHmac('sha1', secret).update('cookie-session').digest();
  const expected = createHmac('sha1', key).update(`${payload}.${timestamp}`).digest('base64url');
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return undefined;

  const timestampBytes = Buffer.from(timestamp, 'base64url');
  if (!timestampBytes.length) return undefined;
  const age = Math.floor(Date.now() / 1000) - timestampBytes.readUIntBE(0, timestampBytes.length);
  if (age < 0 || age > maxAgeSeconds) return undefined;

  try {
    const compressed = payload.startsWith('.');
    const bytes = Buffer.from(compressed ? payload.slice(1) : payload, 'base64url');
    const json = compressed ? inflateSync(bytes, { maxOutputLength: 65536 }) : bytes;
    const id = JSON.parse(json.toString('utf8'))?.pet_session_id;
    return typeof id === 'string' && /^[a-f0-9]{32}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}
