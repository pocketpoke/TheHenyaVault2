import EmoteImage from './emote-image';
import { timestamp } from './stream-card';
import type { ChatFragment } from './twitch-replay';

export type ChatMessage = { seconds: number; author: string; text: string; fragments?: ChatFragment[] };

export function ReplayMessage({ message }: { message: ChatMessage }) {
  return <div className="chat-message">
    <time>{timestamp(message.seconds)}</time>
    <span><b>{message.author}</b> {message.fragments?.map((fragment, index) => fragment.emote
      ? <EmoteImage key={fragment.emote + ':' + index} src={fragment.emote} text={fragment.text} />
      : fragment.text) ?? message.text}</span>
  </div>;
}
