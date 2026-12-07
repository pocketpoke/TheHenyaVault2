import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { path as bundledFfmpeg } from '@ffmpeg-installer/ffmpeg';
import { karaokePreviewSize } from './karaoke-preview';

const run = promisify(execFile);
const sizeLimit = 25 * 1024 ** 2;
const { width, height } = karaokePreviewSize;

export async function encodeKaraokePreview(source: string, output: string, signal?: AbortSignal) {
  await run(process.env.FFMPEG_PATH || bundledFfmpeg, [
    '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-i', source,
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
    '-r', '24', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
    '-b:v', '240k', '-maxrate', '320k', '-bufsize', '640k', '-c:a', 'aac', '-b:a', '64k',
    '-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart', output,
  ], { timeout: 180_000, signal, windowsHide: true });
  const { size } = await stat(output);
  if (!size || size > sizeLimit) throw new Error('Karaoke preview exceeds size limits');
}
