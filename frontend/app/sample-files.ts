import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { dataPaths } from './data-config';

const directory = dataPaths.sampleDir;
export type SamplePlatform = 'twitch' | 'youtube';

export function isSamplePlatform(value: unknown): value is SamplePlatform {
  return value === 'twitch' || value === 'youtube';
}

export function sampleVideo(platform: SamplePlatform, tagged: boolean) {
  const file = tagged ? platform + '-tags.mp4' : platform === 'twitch' ? 'twitch.mp4' : 'youtube.webm';
  return {
    path: path.join(directory, file),
    name: 'henya-813-' + file,
    type: file.endsWith('.mp4') ? 'video/mp4' : 'video/webm',
  };
}

export function sampleChat(platform: SamplePlatform) {
  const file = platform === 'twitch' ? 'twitch-chat.json' : 'youtube-chat.live_chat.json';
  return { path: path.join(directory, file), name: 'henya-813-' + file, type: 'application/json' };
}

export async function taggedSampleDuration(platform: SamplePlatform): Promise<number> {
  const index = JSON.parse(await readFile(path.join(directory, 'tagged-excerpt.json'), 'utf8'));
  const duration = index.files[platform + '-tags.mp4']?.duration_seconds;
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    throw new Error('Sample duration unavailable');
  }
  return duration;
}
