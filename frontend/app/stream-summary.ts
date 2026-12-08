import type { Stream } from './catalog';

export const streamFeatureLabels = {
  twitchChat: 'Twitch chat',
  tags: 'Community tags',
  youtube: 'YouTube version',
  youtubeChat: 'YouTube chat',
} as const;

export type StreamFeature = keyof typeof streamFeatureLabels;
export type StreamSummary = Omit<Stream, 'recordings'> & {
  features: Record<StreamFeature, boolean>;
  otherTitles?: string[];
};

export function getStreamFeatures(stream: Stream | StreamSummary): Record<StreamFeature, boolean> {
  if ('features' in stream) return stream.features;
  return {
    twitchChat: stream.recordings.some(item => item.platform === 'Twitch' && item.chat),
    tags: stream.recordings.some(item => item.hasTags),
    youtube: stream.recordings.some(item => item.platform === 'YouTube'),
    youtubeChat: stream.recordings.some(item => item.platform === 'YouTube' && item.chat),
  };
}

export function summarizeStream(stream: Stream): StreamSummary {
  const { recordings, ...summary } = stream;
  const titles = [...new Set(recordings.map(recording => recording.title))].filter(title => title !== stream.title);
  return { ...summary, features: getStreamFeatures(stream), otherTitles: titles.length ? titles : undefined };
}

export function relatedStreams(streams: Stream[], selected: Stream) {
  const next = streams.filter(item => item.number > selected.number).slice(-4).reverse();
  if (next.length) return next;
  const candidates = streams.filter(item => item.number !== selected.number);
  return Array.from({ length: Math.min(4, candidates.length) }, () =>
    candidates.splice(Math.floor(Math.random() * candidates.length), 1)[0]);
}
