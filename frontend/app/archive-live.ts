import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { path as bundledFfmpeg } from '@ffmpeg-installer/ffmpeg';
import { archive, loadRecordingSource, loadStreams } from './catalog';
import { sampleVideo, taggedSampleDuration } from './sample-files';
import { sampleMode } from './sample-mode';
import type { LiveChat, LiveProgram, LiveSchedule } from './archive-live-types';
import { replayChatUrl } from './chat-timing';
import { preferredStreamThumbnail } from './stream-thumbnail';
import { vodRevision } from './vod-edits';

type Program = LiveProgram & { id: string; video: string; duration: number; chat?: LiveChat };
let cached: { until: number; revision: string; programs: Promise<Program[]> } | undefined;
const run = promisify(execFile);

export async function archiveLiveVideo(id: string, original = false) {
  const recording = await loadRecordingSource(id);
  if (!recording?.source.video) return null;
  const filename = original ? recording.source.video : recording.source.playback_video || recording.source.video;
  const extension = path.extname(filename).toLowerCase();
  const type = extension === '.mp4' ? 'video/mp4' : extension === '.webm' ? 'video/webm'
    : original && extension === '.mkv' ? 'video/x-matroska' : null;
  if (!type || /[/\\]/.test(filename)) return null;
  const [root, directory, target] = await Promise.all([
    realpath(archive), realpath(recording.directory), realpath(path.join(recording.directory, filename)),
  ]).catch(() => []);
  if (!root || !directory.startsWith(root + path.sep) || path.dirname(target) !== directory
    || path.relative(root, directory).split(path.sep).join('/') !== id.slice(0, id.lastIndexOf('/'))) return null;
  const info = await stat(target).catch(() => null);
  return info?.isFile() && info.size > 0
    ? { path: target, type, stamp: `${info.size}:${info.mtimeMs}`, chatOffset: recording.source.chat_offset_seconds ?? 0 }
    : null;
}

let probed = new Map<string, { stamp: string; seconds: number }>();

async function probeDuration(video: NonNullable<Awaited<ReturnType<typeof archiveLiveVideo>>>) {
  const previous = probed.get(video.path);
  if (previous?.stamp === video.stamp) return previous.seconds;
  const { stderr } = await run(process.env.FFMPEG_PATH || bundledFfmpeg, [
    '-hide_banner', '-nostdin', '-i', video.path, '-map', '0:v:0', '-c', 'copy', '-t', '0', '-f', 'null', '-',
  ], { timeout: 8_000, maxBuffer: 128 * 1024, windowsHide: true }).catch(() => ({ stderr: '' }));
  const match = /Duration:\s+(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : 0;
}

export async function archiveVideoDuration(video: NonNullable<Awaited<ReturnType<typeof archiveLiveVideo>>>, declared?: number) {
  if (typeof declared === 'number' && Number.isFinite(declared) && declared > 0) return declared;
  const seconds = await probeDuration(video);
  if (seconds > 0) probed.set(video.path, { stamp: video.stamp, seconds });
  return seconds;
}

async function loadPrograms(): Promise<Program[]> {
  const streams = await loadStreams();
  const programs: Program[] = [];
  const measurements = new Map<string, { stamp: string; seconds: number }>();
  for (let index = 0; index < streams.length; index += 24) {
    const batch = await Promise.all(streams.slice(index, index + 24).map(async stream => {
      const parts = new Map<number | null, Program>();
      for (const recording of stream.recordings) {
        if (parts.has(recording.part)) continue;
        const video = await archiveLiveVideo(recording.id);
        if (!video) continue;
        const seconds = recording.durationSeconds > 0 ? recording.durationSeconds : await probeDuration(video);
        const duration = Math.round(seconds * 1000);
        if (!recording.durationSeconds) measurements.set(video.path, { stamp: video.stamp, seconds });
        if (!Number.isSafeInteger(duration) || duration <= 0) continue;
        const query = new URLSearchParams({ recording: recording.id });
        const chatUrl = replayChatUrl(recording);
        parts.set(recording.part, { id: recording.id, title: recording.title, streamNumber: stream.number,
          thumbnail: preferredStreamThumbnail(stream.recordings, recording), href: '/vods/' + stream.number + '?' + query,
          video: '/api/live/video?' + query, duration,
          chat: chatUrl ? { url: chatUrl, offset: video.chatOffset, excerptStart: 0 } : undefined });
      }
      return [...parts.values()];
    }));
    programs.push(...batch.flat());
  }
  probed = measurements;
  if (programs.length || !sampleMode) return programs;
  const sample = streams.find(stream => stream.number === 813);
  if (!sample) return [];
  try {
    const info = await stat(sampleVideo('twitch', true).path);
    if (info.isFile() && info.size > 0) {
      const twitch = sample.recordings.find(recording => recording.platform === 'Twitch' && recording.part === null);
      const source = twitch && await loadRecordingSource(twitch.id);
      return [{ id: 'local-sample', title: sample.title, streamNumber: sample.number, thumbnail: sample.thumbnail,
        href: '/vods/813', video: '/sample?platform=twitch&kind=video&excerpt=tagged',
        chat: { url: '/sample?platform=twitch&kind=chat&format=emotes', offset: source?.source.chat_offset_seconds ?? 0, excerptStart: 600 },
        duration: Math.round(await taggedSampleDuration('twitch') * 1000) }];
    }
  } catch {
    // The development sample is optional.
  }
  return [];
}

const epoch = Date.UTC(2025, 0, 1);

function shuffled(programs: Program[], cycle: number) {
  return programs.map(program => ({
    program, rank: createHash('sha256').update(cycle + ':' + program.id).digest('hex'),
  })).sort((a, b) => a.rank.localeCompare(b.rank)).map(item => item.program);
}

function publicProgram({ title, streamNumber, thumbnail, href }: Program): LiveProgram {
  return { title, streamNumber, thumbnail, href };
}

export async function liveSchedule(): Promise<LiveSchedule> {
  const revision = vodRevision();
  if (!cached || cached.until <= Date.now() || cached.revision !== revision) {
    cached = { until: Date.now() + 300_000, revision, programs: loadPrograms().catch(error => { cached = undefined; throw error; }) };
  }
  const programs = await cached.programs;
  if (revision !== vodRevision()) return liveSchedule();
  const serverTime = Date.now();
  if (!programs.length) return { serverTime, current: null, next: null };
  const length = programs.reduce((sum, program) => sum + program.duration, 0);
  const cycle = Math.floor((serverTime - epoch) / length);
  const order = shuffled(programs, cycle);
  let start = epoch + cycle * length;
  const index = order.findIndex(program => {
    if (serverTime < start + program.duration) return true;
    start += program.duration;
    return false;
  });
  const current = order[index];
  const next = order[index + 1] ?? shuffled(programs, cycle + 1)[0];
  return { serverTime, current: { ...publicProgram(current), start, end: start + current.duration, video: current.video, chat: current.chat },
    next: publicProgram(next) };
}
