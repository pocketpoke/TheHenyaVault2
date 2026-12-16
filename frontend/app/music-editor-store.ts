import path from 'node:path';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, realpath, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { path as bundledFfmpeg } from '@ffmpeg-installer/ffmpeg';
import { dataPaths } from './data-config';
import { encodeKaraokePreview } from './karaoke-preview-encoder';
import { defaultReleases, type MusicRelease } from './music-releases';

export type KaraokeEntry = {
  folder: string; song: string; artist: string; hidden: number;
  video: string | null; audio: string | null; thumbnail?: string | null; preview?: string;
};
const karaokeFile = path.join(dataPaths.assetsDir, 'karaoke-catalog.json');
const releaseFile = path.join(dataPaths.assetsDir, 'music-releases.json');
const run = promisify(execFile);
const uploadLimit = 2 * 1024 ** 3;
const mediaNames = { video: 'video.mp4', audio: 'audio.m4a', thumbnail: 'thumbnail.jpg', preview: 'embed-full-v1.mp4' };

export class MusicEditError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function readCatalog<T>(file: string, fallback: T): Promise<T> {
  return readFile(file, 'utf8').then(JSON.parse).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return fallback;
  });
}

export const loadReleases = () => readCatalog(releaseFile, defaultReleases);
export const loadKaraokeEntries = () => readCatalog<KaraokeEntry[]>(karaokeFile, []);

export async function musicRevision() {
  return (await Promise.all([karaokeFile, releaseFile].map(async file => {
    const info = await stat(/* turbopackIgnore: true */ file).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    return info ? `${info.ino}:${info.mtimeMs}:${info.size}` : '';
  }))).join('|');
}

export async function musicEditorCatalog() {
  const revision = await musicRevision();
  const [karaoke, releases] = await Promise.all([loadKaraokeEntries(), loadReleases()]);
  return { revision, karaoke, releases };
}

function text(value: unknown, max: number, label: string, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new MusicEditError(`Check the ${label} field.`);
  return value.trim();
}

function youtubeId(value: string) {
  const url = URL.parse(value);
  if (url?.protocol === 'https:' || url?.protocol === 'http:') {
    if (url.hostname === 'youtu.be') value = url.pathname.slice(1);
    if (['www.youtube.com', 'youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname)) {
      value = url.pathname === '/watch' ? url.searchParams.get('v') ?? '' : (url.pathname.match(/^\/(?:shorts|live)\/([^/]+)$/)?.[1] ?? '');
    }
  }
  if (!/^[\w-]{11}$/.test(value)) throw new MusicEditError('Enter a valid YouTube video link or ID.');
  return value;
}

function replace<T>(items: T[], key: (item: T) => string, previous: string, next: T) {
  if (previous && !items.some(item => key(item) === previous)) throw new MusicEditError('This entry no longer exists.', 409);
  if (items.some(item => key(item) !== previous && key(item) === key(next))) throw new MusicEditError('That entry is already in the catalog.', 409);
  return previous ? items.map(item => key(item) === previous ? next : item) : [...items, next];
}

function karaokeFolder(title: string, artist: string) {
  const part = (value: string) => {
    const chars = [...value.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/^[. ]+|[. ]+$/g, '')];
    while (Buffer.byteLength(chars.join('')) > 110) chars.pop();
    return chars.join('').replace(/[. ]+$/g, '') || 'Untitled';
  };
  return part(title) + ' - ' + part(artist);
}

async function prepareKaraoke(directory: string, body: ReadableStream<Uint8Array>, signal?: AbortSignal) {
  let bytes = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > uploadLimit) callback(new MusicEditError('Upload an MP4 up to 2 GB.', 413));
      else callback(null, chunk);
    },
  });
  const video = path.join(/* turbopackIgnore: true */ directory, mediaNames.video);
  await pipeline(Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]), limit,
    createWriteStream(video, { flags: 'wx' }), { signal });
  if (!bytes) throw new MusicEditError('Choose an MP4 video to upload.');
  const ffmpeg = (args: string[], inputOptions: string[] = [], logLevel = 'error') => run(process.env.FFMPEG_PATH || bundledFfmpeg, [
    '-nostdin', '-hide_banner', '-nostats', '-loglevel', logLevel, '-protocol_whitelist', 'file', '-f', 'mov',
    ...inputOptions, '-i', video, ...args,
  ], { timeout: 300_000, signal, windowsHide: true });
  try {
    const { stderr } = await ffmpeg(['-map', '0:a:0', '-c:a', 'copy', '-movflags', '+faststart', path.join(/* turbopackIgnore: true */ directory, mediaNames.audio)], [], 'info');
    const duration = /Duration:\s+(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
    const seconds = duration ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) : 0;
    const poster = path.join(/* turbopackIgnore: true */ directory, mediaNames.thumbnail);
    const thumbnailArgs = ['-y', '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=min(640\\,iw):-2', '-q:v', '3', poster];
    if (seconds > 0) {
      await ffmpeg(thumbnailArgs, ['-ss', String(seconds * (0.05 + Math.random() * 0.9))]);
    }
    if (!(await stat(poster).catch(() => null))?.size) await ffmpeg(thumbnailArgs);
    for (const filename of [mediaNames.video, mediaNames.audio, mediaNames.thumbnail]) {
      if (!(await stat(path.join(directory, filename))).size) throw new Error('Empty media');
    }
  } catch {
    throw new MusicEditError('Could not extract audio and a thumbnail. Use an MP4 with a video track and audio compatible with M4A, such as AAC.');
  }
  try {
    await encodeKaraokePreview(video, path.join(/* turbopackIgnore: true */ directory, mediaNames.preview), signal);
  } catch (error) {
    console.error('Could not prepare Karaoke upload embed', error);
    throw new MusicEditError('Could not prepare the Karaoke embed. Use a video that can be compressed to 25 MiB.');
  }
}

export async function saveMusicEntry(input: Record<string, unknown>, upload?: {
  body: ReadableStream<Uint8Array>; signal: AbortSignal;
}, confirmAccess?: () => Promise<boolean>) {
  if (!input || !['karaoke', 'release'].includes(String(input.kind))) throw new MusicEditError('Choose a music section.');
  const previous = text(input.previous, 255, 'existing entry');
  const title = text(input.title, 200, 'title', true);
  const artist = input.kind === 'karaoke' ? text(input.artist, 200, 'original artist', true) : '';
  if (input.kind === 'karaoke' && !previous && !upload) throw new MusicEditError('Choose an MP4 video to upload.');
  if (upload && input.kind !== 'karaoke') throw new MusicEditError('Video uploads are available for Karaoke.');
  let staging: string | undefined;
  try {
    if (upload) {
      if (input.revision !== await musicRevision()) throw new MusicEditError('The music catalog changed. Reopen the editor and try again.', 409);
      await mkdir(dataPaths.karaokeDir, { recursive: true });
      staging = await mkdtemp(path.join(dataPaths.karaokeDir, '.karaoke-'));
      await prepareKaraoke(staging, upload.body, upload.signal);
    }
    if (confirmAccess && !await confirmAccess()) throw new MusicEditError('Administrator access is required.', 403);
    await commitMusicEntry(input, previous, title, artist, staging);
  } finally {
    if (staging) {
      for (const filename of Object.values(mediaNames)) await unlink(path.join(staging, filename)).catch(() => {});
      await rmdir(staging).catch(() => {});
    }
  }
}

async function commitMusicEntry(input: Record<string, unknown>, previous: string, title: string, artist: string, staging?: string) {
  await mkdir(dataPaths.assetsDir, { recursive: true });
  const lockPath = path.join(dataPaths.assetsDir, '.music-editor.lock');
  const lock = await open(lockPath, 'wx').catch(error => {
    if (error.code === 'EEXIST') throw new MusicEditError('Another music save is in progress. Try again.', 409);
    throw error;
  });
  const file = input.kind === 'karaoke' ? karaokeFile : releaseFile;
  const temporary = file + '.' + randomUUID() + '.tmp';
  const written: string[] = [];
  let newDirectory: string | undefined;
  try {
    if (input.revision !== await musicRevision()) throw new MusicEditError('The music catalog changed. Reopen the editor and try again.', 409);
    let catalog;
    if (input.kind === 'release') {
      const videoId = youtubeId(text(input.youtube, 500, 'YouTube link', true));
      if (input.releaseKind !== 'Cover' && input.releaseKind !== 'Original song') throw new MusicEditError('Choose a release type.');
      const collaborators = text(input.collaborators, 300, 'collaborators');
      catalog = replace(await loadReleases(), item => item.videoId, previous, {
        title, videoId, kind: input.releaseKind, collaborators,
      });
    } else {
      const entries = await loadKaraokeEntries();
      const folder = previous || karaokeFolder(title, artist);
      if (previous && !entries.some(item => item.folder === previous)) throw new MusicEditError('This entry no longer exists.', 409);
      if (!previous && entries.some(item => item.folder.toLowerCase() === folder.toLowerCase())) {
        throw new MusicEditError('A Karaoke track already uses this title and artist folder.', 409);
      }
      const entry: KaraokeEntry = { video: null, audio: null, ...entries.find(item => item.folder === previous),
        folder, song: title, artist, hidden: input.hidden === true ? 1 : 0 };
      if (staging) {
        const root = await realpath(dataPaths.karaokeDir);
        if (path.basename(folder) !== folder || folder === '.' || folder === '..') throw new MusicEditError('The Karaoke archive folder is invalid.');
        const target = path.join(root, folder);
        if (!previous) {
          await mkdir(target).catch(error => {
            if (error.code === 'EEXIST') throw new MusicEditError('This Karaoke archive folder already exists.', 409);
            throw error;
          });
          newDirectory = target;
        } else if (await realpath(target) !== target) {
          throw new MusicEditError('The Karaoke archive folder is invalid.');
        }
        const prefix = previous ? randomUUID() + '-' : '';
        for (const kind of Object.keys(mediaNames) as (keyof typeof mediaNames)[]) {
          const filename = prefix + mediaNames[kind];
          const destination = path.join(target, filename);
          await rename(path.join(/* turbopackIgnore: true */ staging, mediaNames[kind]), destination);
          written.push(destination);
          entry[kind] = filename;
        }
      }
      catalog = replace(entries, item => item.folder, previous, entry);
    }
    await writeFile(temporary, JSON.stringify(catalog, null, 2) + '\n', { flag: 'wx' });
    await rename(temporary, file);
  } catch (error) {
    await Promise.all(written.map(filename => unlink(filename).catch(() => {})));
    if (newDirectory) await rmdir(newDirectory).catch(() => {});
    throw error;
  } finally {
    await unlink(temporary).catch(() => {});
    await lock.close();
    await unlink(lockPath);
  }
}
