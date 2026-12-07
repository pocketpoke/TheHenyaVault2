import { readFileSync } from 'node:fs';
import path from 'node:path';
import { dataPaths } from './data-config';

export type DiscordEmojiIds = Record<string, string>;
type Index = { exact: Map<string, Set<string>>; folded: Map<string, Set<string>> };
let archiveIndex: Index | undefined;

function indexTokens(labels: string[], index: Index) {
  for (const label of labels) {
    for (const [, name, id] of label.matchAll(/<a?:([\w]{2,32}):(\d{17,20})>/g)) {
      for (const [map, key] of [[index.exact, name], [index.folded, name.toLowerCase()]] as const) {
        const ids = map.get(key) ?? new Set<string>();
        ids.add(id);
        map.set(key, ids);
      }
    }
  }
}

function loadArchiveEmojiIds() {
  if (archiveIndex) return archiveIndex;
  const index: Index = { exact: new Map(), folded: new Map() };
  try {
    const file = path.join(dataPaths.archiveDir, 'Streams', 'discord-emojis.json');
    const names = JSON.parse(readFileSync(/* turbopackIgnore: true */ file, 'utf8')) as Record<string, string[]>;
    for (const [name, ids] of Object.entries(names)) {
      const exact = new Set(ids);
      index.exact.set(name, exact);
      const lower = name.toLowerCase();
      index.folded.set(lower, new Set([...(index.folded.get(lower) ?? []), ...exact]));
    }
    archiveIndex = index;
    return index;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return index;
    throw error;
  }
}

export function resolveDiscordEmojiIds(labels: string[]): DiscordEmojiIds {
  const names = new Set(labels.flatMap(label => Array.from(label.matchAll(/:([\w]{2,32}):/g), match => match[1])));
  if (!names.size) return {};
  const recording: Index = { exact: new Map(), folded: new Map() };
  indexTokens(labels, recording);
  const archive = loadArchiveEmojiIds();
  const entries = Array.from(names).flatMap(name => {
    const lower = name.toLowerCase();
    const matches = recording.exact.get(name) ?? recording.folded.get(lower)
      ?? archive.exact.get(name) ?? archive.folded.get(lower);
    return matches?.size === 1 ? [[name, [...matches][0]] as const] : [];
  });
  return Object.fromEntries(entries);
}
