import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sampleChat } from './sample-files';
import { cachedBytes, readCachedBytes } from './emote-cache';
import { sampleMode } from './sample-mode';
import type { ChatFragment } from './twitch-replay';

type Thumbnail = { url: string; width?: number };
type Emoji = {
  emojiId?: string;
  isCustomEmoji?: boolean;
  shortcuts?: string[];
  image?: {
    thumbnails?: Thumbnail[];
    accessibility?: { accessibilityData?: { label?: string } };
  };
};
type Run = { text?: string; emoji?: Emoji };
type Message = { authorName?: { simpleText?: string }; message?: { runs?: Run[] } };
type YoutubeEvent = { replayChatItemAction?: {
  videoOffsetTimeMsec?: string;
  actions?: { addChatItemAction?: { item?: Record<string, Message> } }[];
} };

const chatFile = sampleChat('youtube').path;
const imageHosts = new Set(['fonts.gstatic.com', 'yt3.ggpht.com', 'yt4.ggpht.com', 'yt3.googleusercontent.com', 'yt4.googleusercontent.com']);

function safeThumbnail(value: string) {
  try {
    const image = new URL(value.startsWith('//') ? 'https:' + value : value);
    if (image.protocol !== 'https:' || !imageHosts.has(image.hostname) ||
      image.username || image.password || image.port || image.hash) return null;
    return image;
  } catch {
    return null;
  }
}

function toFragment(run: Run, images: Map<string, URL>): ChatFragment {
  const emoji = run.emoji;
  if (!emoji) return { text: run.text ?? '' };
  const unicode = !emoji.isCustomEmoji && emoji.emojiId && /[^\x00-\x7f]/u.test(emoji.emojiId) ? emoji.emojiId : '';
  const text = unicode || emoji.shortcuts?.[0] || emoji.image?.accessibility?.accessibilityData?.label || 'Emote';
  const thumbnails = (emoji.image?.thumbnails ?? []).slice().sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  for (const thumbnail of thumbnails) {
    const image = safeThumbnail(thumbnail.url);
    if (!image) continue;
    const id = createHash('sha256').update(image.href).digest('hex');
    images.set(id, image);
    return { text, emote: '/emotes?provider=youtube&id=' + id };
  }
  return { text };
}

async function parseReplay(file = chatFile) {
  const raw = await readFile(file, 'utf8');
  const images = new Map<string, URL>();
  const messages: { seconds: number; author: string; text: string; fragments: ChatFragment[] }[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const replay = (JSON.parse(line) as YoutubeEvent).replayChatItemAction;
    const seconds = Number(replay?.videoOffsetTimeMsec) / 1000;
    if (!Number.isFinite(seconds)) continue;
    for (const action of replay?.actions ?? []) {
      const item = action.addChatItemAction?.item;
      const message = item?.liveChatTextMessageRenderer ?? item?.liveChatPaidMessageRenderer;
      const fragments = message?.message?.runs?.map(run => toFragment(run, images)) ?? [];
      const text = fragments.map(fragment => fragment.text).join('');
      if (text) messages.push({ seconds, author: message?.authorName?.simpleText || 'YouTube viewer', text, fragments });
    }
  }
  return { images, messages: messages.sort((a, b) => a.seconds - b.seconds) };
}

let replay: ReturnType<typeof parseReplay> | undefined;

function loadReplay() {
  replay ??= parseReplay().catch(error => {
    replay = undefined;
    throw error;
  });
  return replay;
}

export async function readYoutubeChat(file?: string) {
  const { images, messages } = await (file ? parseReplay(file) : loadReplay());
  const sources = [...images];
  for (let i = 0; i < sources.length; i += 24) {
    await Promise.allSettled(sources.slice(i, i + 24).map(([id, image]) =>
      cachedBytes('sources/youtube/' + id, async () => Buffer.from(image.href))));
  }
  return messages;
}

export async function youtubeEmoteSource(id: string) {
  if (!/^[a-f0-9]{64}$/.test(id)) return;
  const stored = await readCachedBytes('sources/youtube/' + id);
  if (stored) {
    const image = safeThumbnail(stored.toString('utf8'));
    if (image && createHash('sha256').update(image.href).digest('hex') === id) return image;
  }
  if (sampleMode) return (await loadReplay()).images.get(id);
}
