import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dataPaths } from './data-config';

const root = dataPaths.emoteCacheDir;
const pending = new Map<string, Promise<Buffer>>();
const retryAfter = new Map<string, number>();

export async function readCachedBytes(key: string): Promise<Buffer | null> {
  try {
    return await readFile(path.join(root, key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export class EmoteUnavailable extends Error {
  constructor(readonly status: number) {
    super('Emote unavailable');
  }
}

export function cachedBytes(key: string, load: () => Promise<Buffer>): Promise<Buffer> {
  const current = pending.get(key);
  if (current) return current;
  const fill = (async () => {
    const file = path.join(root, key);
    try {
      return await readFile(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if ((retryAfter.get(key) ?? 0) > Date.now()) throw new EmoteUnavailable(503);
    try {
      const bytes = await load();
      await mkdir(path.dirname(file), { recursive: true });
      const temporary = file + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(temporary, bytes, { flag: 'wx' });
        try {
          await link(temporary, file);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          return await readFile(file);
        }
      } finally {
        await unlink(temporary).catch(error => {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        });
      }
      retryAfter.delete(key);
      return bytes;
    } catch (error) {
      retryAfter.set(key, Date.now() + 60_000);
      throw error;
    }
  })().finally(() => pending.delete(key));
  pending.set(key, fill);
  return fill;
}

export async function fetchProviderBytes(url: URL, limit: number): Promise<Buffer> {
  const response = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(7000) });
  if (!response.ok || !response.body) throw new EmoteUnavailable(response.status === 404 ? 404 : 502);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new EmoteUnavailable(502);
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function imageType(bytes: Buffer) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'image/gif';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (bytes.toString('ascii', 4, 12) === 'ftypavif' || bytes.toString('ascii', 4, 12) === 'ftypavis') return 'image/avif';
  return null;
}
