import type { Recording } from './catalog';

export function preferredStreamThumbnail(recordings: Recording[], selected = recordings[0]) {
  if (selected?.platform === 'YouTube' && selected.thumbnail) return selected.thumbnail;
  const youtube = recordings.filter(record => record.platform === 'YouTube' && record.thumbnail);
  return youtube.find(record => record.part === selected?.part)?.thumbnail
    ?? youtube[0]?.thumbnail ?? selected?.thumbnail ?? null;
}
