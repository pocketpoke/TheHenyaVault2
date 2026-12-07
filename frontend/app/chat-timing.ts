import type { Recording } from './catalog';

export function replayChatUrl(recording?: Recording, sampleUrl?: string | null) {
  if (sampleUrl) return sampleUrl + '&kind=chat&format=emotes';
  return recording?.chat ? '/recording/chat?' + new URLSearchParams({ id: recording.id }) : null;
}

export function offsetChat<T extends { seconds: number }>(messages: T[] | null | undefined, offset: number, excerptStart: number) {
  return messages?.map(message => ({ ...message, seconds: replaySeconds(message.seconds, offset, excerptStart) }))
    .filter(message => message.seconds >= 0) ?? [];
}

export function replaySeconds(seconds: number, offset: number, excerptStart: number) {
  return Math.max(0, seconds + offset) - excerptStart;
}
