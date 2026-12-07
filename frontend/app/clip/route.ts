import { path as bundledFfmpeg } from '@ffmpeg-installer/ffmpeg';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, rmdir, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { isSamplePlatform, sampleVideo, taggedSampleDuration } from '../sample-files';
import { sampleMode } from '../sample-mode';
import { canViewVod } from '../vod-access';
import { archiveLiveVideo, archiveVideoDuration } from '../archive-live';
import { loadRecordingSource } from '../catalog';
import { recordingStreamNumber } from '../vod-edits';

const run = promisify(execFile);
let activeClips = 0;

function error(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

export async function POST(request: Request) {
  let input: { recording?: unknown; platform?: unknown; start?: unknown; end?: unknown };
  try {
    input = await request.json();
  } catch {
    return error('Enter valid clip times.', 400);
  }
  const { recording, platform, start, end } = input ?? {};
  if (typeof start !== 'number' || typeof end !== 'number' ||
      !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end - start > 1800) {
    return error('Choose a valid start and end time.', 400);
  }
  const id = typeof recording === 'string' ? recording : '';
  const samplePlatform = sampleMode && isSamplePlatform(platform) && (!id || recordingStreamNumber(id) === 813) ? platform : null;
  const number = samplePlatform ? 813 : recordingStreamNumber(id);
  if (!number || !await canViewVod(number)) return new Response(null, { status: 404 });
  if (activeClips >= 2) return error('The clip maker is busy. Try again in a moment.', 429);
  activeClips++;

  let workspace: string | undefined;
  let output: string | undefined;
  let streaming = false;
  const cleanup = async () => {
    if (output) await unlink(output).catch(() => {});
    if (workspace) await rmdir(workspace).catch(() => {});
  };

  try {
    const archiveVideo = samplePlatform ? null : await archiveLiveVideo(id);
    const source = samplePlatform ? sampleVideo(samplePlatform, true) : archiveVideo;
    if (!source) return new Response(null, { status: 404 });
    const duration = samplePlatform ? await taggedSampleDuration(samplePlatform)
      : archiveVideo ? await archiveVideoDuration(archiveVideo, (await loadRecordingSource(id))?.source.duration_seconds) : 0;
    if (end > duration || end - start < 0.25) {
      return error('Choose at least a quarter second within the video.', 400);
    }
    workspace = await mkdtemp(path.join(tmpdir(), 'henya-clip-'));
    output = path.join(workspace, 'clip.mp4');
    await run(process.env.FFMPEG_PATH || bundledFfmpeg, [
      '-nostdin', '-hide_banner', '-loglevel', 'error',
      '-ss', String(start), '-i', source.path, '-t', String(end - start),
      '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast',
      '-crf', '23', '-threads', '2', '-c:a', 'aac', '-movflags', '+faststart', output,
    ], { timeout: 120_000, windowsHide: true, signal: request.signal });
    const { size } = await stat(/*turbopackIgnore: true*/ output);
    const file = createReadStream(/*turbopackIgnore: true*/ output);
    file.once('close', () => void cleanup());
    const body = Readable.toWeb(file) as ReadableStream<Uint8Array>;
    const response = new Response(body, { headers: {
      'Content-Type': 'video/mp4',
      'Content-Length': String(size),
      'Content-Disposition': `attachment; filename="henya-${number}-clip.mp4"`,
      'Cache-Control': 'no-store',
    } });
    streaming = true;
    return response;
  } catch (cause) {
    console.error('Clip export failed', cause);
    return error('The clip could not be created.', 500);
  } finally {
    activeClips--;
    if (!streaming) await cleanup();
  }
}
