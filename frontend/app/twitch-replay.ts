import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { sampleChat } from './sample-files';
import { sampleMode } from './sample-mode';
import { cachedBytes, fetchProviderBytes, imageType } from './emote-cache';

type EmbeddedImage = { id: string; name?: string; data?: string };
type Fragment = { text?: string; emoticon?: { emoticon_id: string } | null };
type ArchiveChat = {
  streamer?: { id?: number };
  comments: {
    content_offset_seconds: number;
    commenter?: { display_name?: string };
    message?: { body?: string; fragments?: Fragment[] };
  }[];
  embeddedData?: { firstParty?: EmbeddedImage[]; thirdParty?: EmbeddedImage[] };
};
export type ChatFragment = { text: string; emote?: string };
export const twitchEmoteId = /^(?:\d{1,20}|emotesv2_[a-f0-9]{32})$/i;
export const sevenTvEmoteId = /^(?:[a-f0-9]{24}|[0-9a-hjkmnp-tv-z]{26})$/i;
export const embeddedEmoteId = /^[\w-]{1,80}$/;

const chatFile = sampleChat('twitch').path;
let archive: Promise<ArchiveChat> | undefined;

function loadArchive() {
  archive ??= readFile(chatFile, 'utf8').then(raw => JSON.parse(raw) as ArchiveChat).catch(error => {
    archive = undefined;
    throw error;
  });
  return archive;
}

async function sevenTvJson(route: string) {
  const bytes = await cachedBytes('catalog/' + route + '.json', async () => {
    const data = await fetchProviderBytes(new URL('https://7tv.io/v3/' + route), 4 * 1024 * 1024);
    JSON.parse(data.toString('utf8'));
    return data;
  });
  return JSON.parse(bytes.toString('utf8'));
}

type SevenTvEntry = { id: string; name: string };
type SevenTvSet = { id?: string; emotes?: SevenTvEntry[] };
async function loadSevenTv(channelId?: number) {
  const channel = channelId && Number.isSafeInteger(channelId) && channelId > 0
    ? sevenTvJson('users/twitch/' + channelId).then(async (data: { emote_set?: SevenTvSet; emote_set_id?: string }) => {
      const set = data.emote_set;
      if (Array.isArray(set?.emotes)) return set.emotes;
      const id = set?.id ?? data.emote_set_id;
      return id && sevenTvEmoteId.test(id)
        ? (await sevenTvJson('emote-sets/' + id) as SevenTvSet).emotes ?? []
        : [];
    })
    : Promise.resolve([] as SevenTvEntry[]);
  const [globalSet, channelSet] = await Promise.allSettled([
    sevenTvJson('emote-sets/global').then((data: SevenTvSet) => data.emotes ?? []),
    channel,
  ]);
  const names = new Map<string, string>();
  for (const set of [globalSet, channelSet]) {
    if (set.status !== 'fulfilled') continue;
    for (const emote of set.value) {
      if (typeof emote.name === 'string' && sevenTvEmoteId.test(emote.id)) names.set(emote.name, emote.id);
    }
  }
  return names;
}

export async function archivedEmote(kind: 'archive-twitch' | 'archive-third-party', id: string) {
  if (!sampleMode || /^sha256-[a-f0-9]{64}$/.test(id)) return null; // Archive images are cached during replay parsing.
  const data = (await loadArchive()).embeddedData;
  const list = kind === 'archive-twitch' ? data?.firstParty : data?.thirdParty;
  const encoded = list?.find(emote => emote.id === id)?.data;
  if (!encoded || encoded.length > 3_000_000) return null;
  const bytes = Buffer.from(encoded, 'base64');
  return imageType(bytes) ? bytes : null;
}

function emoteUrl(provider: string, id: string) {
  return '/emotes?' + new URLSearchParams({ provider, id });
}

export async function readTwitchChat(file?: string) {
  const { comments, streamer, embeddedData } = file ? JSON.parse(await readFile(file, 'utf8')) as ArchiveChat : await loadArchive();
  const native = new Map((embeddedData?.firstParty ?? []).filter(item => item.data).map(item => [item.id, item]));
  const historical = new Map((embeddedData?.thirdParty ?? [])
    .filter(item => item.name && item.data)
    .map(item => [item.name!, item]));
  const channel = Number(streamer?.id);
  const sevenTv = await loadSevenTv(channel);
  const embedded = new Map<EmbeddedImage, string | undefined>();
  const cache = new Map<string, Buffer>();

  function embeddedUrl(provider: 'archive-twitch' | 'archive-third-party', entry: EmbeddedImage) {
    if (embedded.has(entry)) return embedded.get(entry);
    let url: string | undefined;
    if (typeof entry.data === 'string' && entry.data.length <= 3_000_000) {
      const bytes = Buffer.from(entry.data, 'base64');
      if (imageType(bytes)) {
        const id = 'sha256-' + createHash('sha256').update(bytes).digest('hex');
        cache.set('images/' + provider + '/' + id, bytes);
        url = emoteUrl(provider, id);
      }
    }
    embedded.set(entry, url);
    return url;
  }

  function textFragments(text: string): ChatFragment[] {
    return text.split(/(\s+)/).filter(Boolean).map(word => {
      const stored = historical.get(word);
      const embedded = stored && embeddedUrl('archive-third-party', stored);
      if (embedded) return { text: word, emote: embedded };
      const id = sevenTv.get(word);
      return id ? { text: word, emote: emoteUrl('7tv', id) } : { text: word };
    });
  }

  const messages = comments.flatMap(comment => {
    const { content_offset_seconds: seconds, commenter, message } = comment;
    if (!Number.isFinite(seconds) || !message?.body) return [];
    const fragments = message.fragments?.length ? message.fragments : [{ text: message.body }];
    const rendered = fragments.flatMap(fragment => {
      const text = fragment.text ?? '';
      const id = fragment.emoticon?.emoticon_id;
      const stored = id && native.get(id);
      const embedded = stored && embeddedUrl('archive-twitch', stored);
      if (embedded) return [{ text, emote: embedded }];
      if (id && twitchEmoteId.test(id)) return [{ text, emote: emoteUrl('twitch', id) }];
      return textFragments(text);
    });
    return [{ seconds, author: commenter?.display_name || 'Twitch viewer', text: message.body,
      fragments: rendered.some(fragment => fragment.emote) ? rendered : undefined }];
  }).sort((a, b) => a.seconds - b.seconds);
  const images = [...cache];
  for (let i = 0; i < images.length; i += 24) {
    await Promise.allSettled(images.slice(i, i + 24).map(([key, bytes]) => cachedBytes(key, async () => bytes)));
  }
  return messages;
}
