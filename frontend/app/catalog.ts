import path from 'node:path';
import sharp from 'sharp';
import { resolveDiscordEmojiIds } from './discord-emojis';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';

import { dataPaths } from './data-config';
import { loadKaraokeEntries, loadReleases } from './music-editor-store';
import type { VodFields } from './vod-edit-types';

export const { archiveDir: archive, assetsDir: snapshots, karaokeDir: karaoke, picturesDir: pictureRoot } = dataPaths;

export type Annotation = { t: number; labels: string[] };
type Source = {
  vod_id: string; video: string; title: string | null; source_url: string | null; chat: string | null;
  thumbnail: string | null; tags?: Annotation[]; categories?: { name: string }[];
  annotations_from?: string; row_index?: number; tags_offset_seconds: number; chat_offset_seconds: number;
  duration_seconds?: number;
  playback_video?: string;
  original_thumbnail?: string | null;
  shared_annotations?: { tags: Annotation[]; categories: { name: string }[] };
};
type Sidecar = { platform: string; part: number | null; sources: Source[] };
export type Recording = {
  id: string; vodId: string; youtubeIndex: string; platform: string; part: number | null; title: string;
  thumbnail: string | null; source: string | null; chat: boolean; hasTags: boolean; categories: string[];
  durationSeconds?: number;
};
export type Stream = {
  number: number; date: string; title: string; thumbnail: string | null;
  recordings: Recording[]; categories: string[]; durationSeconds: number | null;
  private?: boolean;
};
export type Model = {
  slug: string; dir_name: string; name: string; released: string; type: string; image: string;
  debut_vod: string | null; hidden: number;
  credits: { role: string; name: string; url: string | null }[];
  toggles: { category: string; filename: string; label?: string; imagePath?: string }[];
  editor_revision?: string;
  updates: { date: string; description: string }[];
  history: { date: string; description: string }[];
};
export type Song = { folder: string; title: string; artist: string; image: string | null; video: string | null; audio: string | null };
export type Picture = { filename: string; url: string; width: number; height: number };

export function asset(kind: string, file: string) {
  if (kind === 'pictures') return '/picture-image?' + new URLSearchParams({ path: file });
  return '/assets?' + new URLSearchParams({ kind, path: file });
}

const pictureExtension = /\.(?:avif|gif|jpe?g|png|webp)$/i;

export async function loadPicturePreviews(limit = 24) {
  const files = await readdir(pictureRoot, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const images = files.filter(file => file.isFile() && pictureExtension.test(file.name));
  return Array.from({ length: Math.min(limit, images.length) }, () => {
    const [image] = images.splice(Math.floor(Math.random() * images.length), 1);
    return asset('pictures', image.name);
  });
}

export async function loadPictures(filenames?: string[]) {
  if (filenames?.length === 0) return [];
  const selected = filenames ? new Set(filenames) : null;
  const files = await readdir(pictureRoot, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const images = files.filter(file => file.isFile() && (!selected || selected.has(file.name)) && pictureExtension.test(file.name))
    .map(file => file.name).sort();
  const pictures: Picture[] = [];
  for (let index = 0; index < images.length; index += 32) {
    const batch = await Promise.all(images.slice(index, index + 32).map(async file => {
      const metadata = await sharp(path.join(pictureRoot, file)).metadata().catch(() => null);
      const { width, height } = metadata?.autoOrient ?? {};
      return width && height ? { filename: file, url: asset('pictures', file), width, height } : null;
    }));
    pictures.push(...batch.filter(picture => picture !== null));
  }
  return pictures;
}

async function json<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, 'utf8')) as T;
}

async function directories(dir: string) {
  return (await readdir(dir, { withFileTypes: true })).filter(item => item.isDirectory()).map(item => item.name);
}

function missingCatalog<T>(fallback: () => T) {
  return (error: NodeJS.ErrnoException): T => {
    if (error.code === 'ENOENT') return fallback();
    throw error;
  };
}

type IndexedTag = { recording: Recording; annotation: Annotation; offset: number; streamNumber: number };

async function getStream(day: string, includePrivate: boolean, tags?: IndexedTag[]): Promise<Stream | null> {
  const root = path.join(archive, 'Streams', day);
  const event = await json<{ number: number; date: string; private?: boolean; pendingEdit?: { visibility?: boolean } }>(path.join(root, 'stream.json'));
  const privateStream = Boolean(event.private || event.pendingEdit?.visibility);
  if (privateStream && !includePrivate) return null;
  const recordings: Recording[] = [];
  const twitchDurations: (number | undefined)[] = [];
  for (const platform of ['Twitch', 'YouTube']) {
    const folder = path.join(root, platform);
    const parts = await directories(folder).catch(error => {
      if (error.code === 'ENOENT') return [] as string[];
      throw error;
    });
    const numbered = parts.filter(name => /^\d+$/.test(name)).sort((a, b) => Number(a) - Number(b));
    for (const part of numbered.length ? numbered : ['']) {
      const relative = ['Streams', day, platform, part].filter(Boolean).join('/');
      const record = await json<Sidecar>(path.join(archive, relative, 'recording.json')).catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!record) continue;
      record.sources.forEach((source, i) => {
        const id = relative + '/' + i;
        const title = sourceTitle(source);
        const duration = Number.isFinite(source.duration_seconds) && source.duration_seconds > 0 ? source.duration_seconds : undefined;
        if (platform === 'Twitch') twitchDurations.push(duration);
        recordings.push({
          id, vodId: source.vod_id, youtubeIndex: sourceYoutubeIndex(platform, source, i), platform, part: record.part, title,
          thumbnail: source.thumbnail ? asset('stream', relative + '/' + source.thumbnail) : null,
          source: source.source_url, chat: Boolean(source.chat), hasTags: Boolean(source.tags?.length),
          categories: source.categories?.map(category => category.name) ?? [],
          durationSeconds: duration,
        });
        if (tags && !source.annotations_from) {
          for (const annotation of source.tags ?? []) {
            tags.push({ recording: recordings.at(-1)!, annotation, offset: source.tags_offset_seconds, streamNumber: event.number });
          }
        }
      });
    }
  }
  const lead = recordings[0];
  return {
    number: event.number, date: event.date, private: privateStream, title: lead?.title ?? 'Stream ' + event.number,
    thumbnail: lead?.thumbnail ?? null, recordings,
    durationSeconds: twitchDurations.length && twitchDurations.every(seconds => seconds !== undefined)
      ? twitchDurations.reduce((total, seconds) => total + (seconds ?? 0), 0)
      : null,
    categories: [...new Set(recordings.flatMap(record => record.categories))],
  };
}

export type ModelCatalog = {
  models: Omit<Model, 'credits' | 'toggles' | 'updates' | 'history'>[];
  model_credits: (Model['credits'][number] & { model_slug: string })[];
  model_toggles: (Model['toggles'][number] & { model_slug: string })[];
  model_updates: (Model['updates'][number] & { model_slug: string })[];
  model_history: (Model['history'][number] & { model_slug: string })[];
};

export async function loadStreams(tags?: IndexedTag[], includePrivate = false) {
  const days = (await directories(path.join(archive, 'Streams')).catch(missingCatalog(() => [])))
    .filter(day => /^\d+ - \d{2,4}-\d{2}-\d{2}$/.test(day));
  const streams: Stream[] = [];
  for (let i = 0; i < days.length; i += 32) {
    const batch = await Promise.all(days.slice(i, i + 32).map(day => getStream(day, includePrivate, tags)));
    streams.push(...batch.filter(stream => stream !== null));
  }
  streams.sort((a, b) => b.number - a.number);
  return streams;
}

export async function loadCatalog(tags?: IndexedTag[], includePrivate = false) {
  const streams = await loadStreams(tags, includePrivate);
  const catalog = await json<ModelCatalog>(path.join(snapshots, 'model-catalog.json')).catch(missingCatalog<ModelCatalog>(() => ({
    models: [], model_credits: [], model_toggles: [], model_updates: [], model_history: [],
  })));
  const models = await Promise.all(catalog.models.filter(item => !item.hidden).map(async item => {
    const dir = path.join(dataPaths.modelsDir, item.dir_name);
    const files = await readdir(dir, { recursive: true, withFileTypes: true }).catch(missingCatalog(() => []));
    const images = files.filter(file => file.isFile());
    return {
      ...item,
      credits: catalog.model_credits.filter(row => row.model_slug === item.slug),
      toggles: catalog.model_toggles.filter(row => row.model_slug === item.slug).map(toggle => {
        const file = images.find(image => image.name === toggle.filename &&
          image.parentPath.split(path.sep).includes(toggle.category))
          ?? images.find(image => image.name === toggle.filename);
        return {
          ...toggle,
          imagePath: file ? path.relative(dataPaths.modelsDir, path.join(file.parentPath, file.name)).split(path.sep).join('/') : undefined,
        };
      }),
      updates: catalog.model_updates.filter(row => row.model_slug === item.slug),
      history: catalog.model_history.filter(row => row.model_slug === item.slug),
    };
  }));
  const [karaokeEntries, releases] = await Promise.all([loadKaraokeEntries(), loadReleases()]);
  const songs = await Promise.all(karaokeEntries.filter(entry => !entry.hidden)
    .sort((a, b) => a.folder.localeCompare(b.folder)).map(async entry => {
      const media = async (filename: string | null) => {
        if (!filename) return null;
        const file = `${entry.folder}/${filename}`;
        const exists = await stat(path.join(karaoke, file)).then(info => info.isFile() && info.size > 0).catch(() => false);
        return exists ? asset('karaoke', file) : null;
      };
      const [image, video, audio] = await Promise.all([media(entry.thumbnail === undefined ? 'thumbnail.jpg' : entry.thumbnail), media(entry.video), media(entry.audio)]);
      return { folder: entry.folder, title: entry.song || entry.folder, artist: entry.artist, image, video, audio };
    }));
  return { streams, models, songs, releases };
}

function sourceYoutubeIndex(platform: string, source: Source, index: number) {
  return platform === 'YouTube' ? String((source.row_index ?? index) + 1) : '';
}

export async function loadRecordingSource(id: string) {
  const match = /^Streams\/([^/]+)\/(Twitch|YouTube)(?:\/(\d+))?\/(\d+)$/.exec(id);
  if (!match || !/^\d+ - \d{2,4}-\d{2}-\d{2}$/.test(match[1])) return null;
  const directory = path.join(archive, 'Streams', match[1], match[2], match[3] || '');
  const canonical = await Promise.all([realpath(archive), realpath(directory)]).catch(() => null);
  if (!canonical || path.relative(canonical[0], canonical[1]).split(path.sep).join('/') !== id.slice(0, id.lastIndexOf('/'))) return null;
  const sidecar = await json<Sidecar>(path.join(directory, 'recording.json')).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const index = Number(match[4]);
  const source = sidecar?.sources[index];
  return source ? { source, directory, eventFolder: match[1], platform: match[2], part: sidecar.part,
    youtubeIndex: sourceYoutubeIndex(match[2], source, index) } : null;
}

function sourceTitle(source: Source) {
  return source.title?.trim() || source.video.replace(/\.[^.]+$/, '');
}

export async function loadVodFields(id: string): Promise<VodFields | null> {
  const recording = await loadRecordingSource(id);
  if (!recording) return null;
  const { source, directory, eventFolder } = recording;
  let tags = source.tags ?? [];
  let categories = source.categories ?? [];
  if (source.annotations_from) {
    const from = path.resolve(directory, source.annotations_from);
    const event = path.join(archive, 'Streams', eventFolder) + path.sep;
    if (!from.startsWith(event) || path.basename(from) !== 'recording.json') return null;
    const owner = await json<Sidecar>(from);
    const matchSource = owner.sources.find(value =>
      value.vod_id === source.vod_id);
    tags = matchSource?.shared_annotations?.tags ?? matchSource?.tags ?? [];
    categories = matchSource?.shared_annotations?.categories ?? matchSource?.categories ?? [];
  }
  return { title: sourceTitle(source), categories: categories.map(category => category.name), tags,
    chatOffset: source.chat_offset_seconds ?? 0, tagsOffset: source.tags_offset_seconds ?? 0,
    thumbnail: source.thumbnail ? asset('stream', id.slice(0, id.lastIndexOf('/')) + '/' + source.thumbnail) : null };
}

export async function loadRecording(id: string) {
  const fields = await loadVodFields(id);
  if (!fields) return null;
  return { ...fields, categories: fields.categories.map(name => ({ name })),
    discordEmojiIds: resolveDiscordEmojiIds(fields.tags.flatMap(tag => tag.labels)) };
}
