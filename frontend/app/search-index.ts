import { asset, loadCatalog } from './catalog';
import { resolveDiscordEmojiIds } from './discord-emojis';
import { releaseThumbnail } from './music-releases';
import { musicRevision } from './music-editor-store';
import { searchKinds, type SearchHit } from './search-types';
import { sampleMode } from './sample-mode';
import { vodRevision } from './vod-edits';
import { modelCatalogRevision } from './model-editor-store';

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
type Entry = { hit: SearchHit; title: string; text: string };
const caches = new Map<boolean, { expires: number; revision: string; entries: Promise<Entry[]> }>();

async function buildIndex(includePrivate: boolean) {
  const tags: NonNullable<Parameters<typeof loadCatalog>[0]> = [];
  const { streams, models, songs, releases } = await loadCatalog(tags, includePrivate);
  const privateStreams = new Set(streams.filter(stream => stream.private).map(stream => stream.number));
  const entries: Entry[] = [];
  function add(hit: SearchHit, keywords = '') {
    entries.push({ hit, title: normalize(hit.title), text: normalize([hit.title, hit.detail, keywords].join(' ')) });
  }
  const categories = new Set(streams.flatMap(stream => stream.categories));
  for (const category of categories) {
    if (category.trim()) add({ kind: 'Categories', title: category, detail: 'Browse streams',
      href: '/vods?' + new URLSearchParams({ category }) });
  }
  for (const stream of streams) {
    add({ kind: 'VODs', title: stream.title, detail: `Stream ${stream.number} · ${stream.date}`,
      href: '/vods/' + stream.number, image: stream.thumbnail, private: stream.private },
    [...stream.categories, ...stream.recordings.flatMap(recording => [recording.title, recording.vodId])].join(' '));
  }
  for (const song of songs) {
    add({ kind: 'Music', title: song.title, detail: song.artist ? 'Karaoke · ' + song.artist : 'Karaoke',
      href: '/music/' + encodeURIComponent(song.folder) + (song.video ? '/video' : '/audio'), image: song.image });
  }
  for (const release of releases) {
    add({ kind: 'Music', title: release.title, detail: [release.kind, release.collaborators].filter(Boolean).join(' · '),
      href: 'https://www.youtube.com/watch?v=' + release.videoId, image: releaseThumbnail(release.videoId) });
  }
  for (const model of models) {
    add({ kind: 'Models', title: model.name || model.dir_name, detail: model.type,
      href: '/models/' + encodeURIComponent(model.slug), image: model.image ? asset('models', model.dir_name + '/' + model.image) : null },
    [model.dir_name, model.released, ...model.credits.map(credit => credit.name)].join(' '));
  }
  tags.sort((a, b) => b.streamNumber - a.streamNumber || a.recording.id.localeCompare(b.recording.id) || a.annotation.t - b.annotation.t);
  const recordingLabels = new Map<string, string[]>();
  for (const { recording, annotation } of tags) {
    const labels = recordingLabels.get(recording.id) ?? [];
    labels.push(...annotation.labels);
    recordingLabels.set(recording.id, labels);
  }
  const recordingEmojis = new Map([...recordingLabels].map(([id, labels]) => [id, resolveDiscordEmojiIds(labels)]));
  for (const { recording, annotation, offset, streamNumber } of tags) {
    const title = annotation.labels.map(label => label.replace(/<a?:(\w+):\d+>/g, ':$1:')
      .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1').replace(/[*_`~|]/g, '').trim()).filter(Boolean).join(' · ');
    if (!title) continue;
    const seconds = Math.floor(Math.max(0, annotation.t + (offset || 0)));
    const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map((part, i) => i ? String(part).padStart(2, '0') : String(part)).join(':');
    const query = new URLSearchParams({ recording: recording.id });
    const localSample = sampleMode && streamNumber === 813 && recording.part === null;
    if (!localSample || (seconds >= 600 && seconds < 690)) query.set('t', String(localSample ? seconds - 600 : seconds));
    const names = new Set(annotation.labels.flatMap(label => Array.from(label.matchAll(/:([\w]{2,32}):/g), match => match[1])));
    const emojiIds = Object.fromEntries(Object.entries(recordingEmojis.get(recording.id) ?? {}).filter(([name]) => names.has(name)));
    add({ kind: 'Community Tags', title, detail: `Stream ${streamNumber} · ${recording.platform} · ${time}`,
      href: '/vods/' + streamNumber + '?' + query, image: recording.thumbnail, private: privateStreams.has(streamNumber),
      tag: { labels: annotation.labels, emojiIds } });
    // A tag result should match the tag itself, independently of the stream title.
    entries.at(-1)!.text = normalize(title);
  }
  return entries;
}

export async function findSearchHits(query: string, perKind = Infinity, includePrivate = false) {
  const phrase = normalize(query.slice(0, 160));
  if (!phrase) return [];
  const revision = vodRevision() + '|' + await modelCatalogRevision() + '|' + await musicRevision();
  let cache = caches.get(includePrivate);
  if (!cache || Date.now() >= cache.expires || cache.revision !== revision) {
    cache = { expires: Date.now() + 60_000, revision, entries: buildIndex(includePrivate).catch(error => { caches.delete(includePrivate); throw error; }) };
    caches.set(includePrivate, cache);
  }
  const terms = phrase.split(' ');
  const matches = (await cache.entries).filter(entry => terms.every(term => entry.text.includes(term)));
  if (revision !== vodRevision() + '|' + await modelCatalogRevision() + '|' + await musicRevision()) return findSearchHits(query, perKind, includePrivate);
  matches.sort((a, b) => score(b.title) - score(a.title));
  function score(title: string) {
    return title === phrase ? 3 : title.startsWith(phrase) ? 2 : title.includes(phrase) ? 1 : 0;
  }
  return searchKinds.flatMap(kind => matches.filter(entry => entry.hit.kind === kind).slice(0, perKind).map(entry => entry.hit));
}
