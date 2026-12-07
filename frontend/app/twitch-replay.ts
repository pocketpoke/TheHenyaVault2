import { readFile } from 'node:fs/promises';
import { sampleChat } from './sample-files';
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
  if (file) return comments.flatMap(({ content_offset_seconds: seconds, commenter, message }) =>
    Number.isFinite(seconds) && message?.body
      ? [{ seconds, author: commenter?.display_name || 'Twitch viewer', text: message.body }] : [])
    .sort((a, b) => a.seconds - b.seconds);
  const native = new Set((embeddedData?.firstParty ?? []).filter(item => item.data).map(item => item.id));
  const historical = new Map((embeddedData?.thirdParty ?? [])
    .filter(item => item.name && item.data && embeddedEmoteId.test(item.id))
    .map(item => [item.name!, item.id]));
  const sevenTv = await loadSevenTv(streamer?.id);

  function textFragments(text: string): ChatFragment[] {
    return text.split(/(\s+)/).filter(Boolean).map(word => {
      const stored = historical.get(word);
      if (stored) return { text: word, emote: emoteUrl('archive-third-party', stored) };
      const id = sevenTv.get(word);
      return id ? { text: word, emote: emoteUrl('7tv', id) } : { text: word };
    });
  }

  return comments.flatMap(comment => {
    const { content_offset_seconds: seconds, commenter, message } = comment;
    if (!Number.isFinite(seconds) || !message?.body) return [];
    const fragments = message.fragments?.length ? message.fragments : [{ text: message.body }];
    const rendered = fragments.flatMap(fragment => {
      const text = fragment.text ?? '';
      const id = fragment.emoticon?.emoticon_id;
      if (id && native.has(id) && embeddedEmoteId.test(id)) {
        return [{ text, emote: emoteUrl('archive-twitch', id) }];
      }
      if (id && twitchEmoteId.test(id)) return [{ text, emote: emoteUrl('twitch', id) }];
      return textFragments(text);
    });
    return [{ seconds, author: commenter?.display_name || 'Twitch viewer', text: message.body, fragments: rendered }];
  }).sort((a, b) => a.seconds - b.seconds);
}
