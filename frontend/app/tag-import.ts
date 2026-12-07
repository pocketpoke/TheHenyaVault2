import type { Annotation } from './catalog';

type ExportTag = { time: number; label: string };

function absoluteTime(value: unknown) {
  return typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN;
}

export function readTagExport(text: string): ExportTag[] {
  let data: unknown;
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new Error('Choose a valid JSON file.'); }
  if (!Array.isArray(data) || !data.length || data.length > 2000) {
    throw new Error('The export must contain between 1 and 2,000 tag entries.');
  }
  const result: ExportTag[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') throw new Error('The file contains an invalid tag entry.');
    if (item.deleted === true || item.deleted === 1 || item.deleted === '1') continue;
    const time = absoluteTime(item.time);
    const label = typeof item.message === 'string' ? item.message.trim() : '';
    if (!Number.isFinite(time) || !label || label.length > 2000) {
      throw new Error('Each tag needs an ISO timestamp with a time zone and a message of up to 2,000 characters.');
    }
    result.push({ time, label });
  }
  if (!result.length) throw new Error('The export has no active community tags.');
  return result;
}

export function inferTagStart(imported: ExportTag[], existing: Annotation[]) {
  const known = new Map<string, number[]>();
  const counts = new Map<string, number>();
  for (const tag of existing) {
    for (const label of tag.labels) known.set(label, [...(known.get(label) ?? []), tag.t]);
  }
  for (const { label } of imported) counts.set(label, (counts.get(label) ?? 0) + 1);
  const matches = imported.flatMap(({ time, label }) => {
    const positions = known.get(label);
    return positions?.length === 1 && counts.get(label) === 1 ? [time - positions[0] * 1000] : [];
  });
  if (matches.length < 2) return '';
  const first = Math.min(...matches);
  const last = Math.max(...matches);
  return last - first < 1000 ? new Date(Math.round((first + last) / 2)).toISOString() : '';
}

export function importCommunityTags(imported: ExportTag[], start: string): Annotation[] {
  const origin = absoluteTime(start.trim());
  if (!Number.isFinite(origin)) throw new Error('Enter the recording start as an ISO timestamp with a time zone.');
  const groups = new Map<number, string[]>();
  for (const { time, label } of imported) {
    const seconds = Math.round((time - origin) / 1000);
    if (seconds < 0 || seconds > 604800) throw new Error('A tag falls outside the supported range. Check the recording start time.');
    const labels = groups.get(seconds) ?? [];
    if (labels.length >= 30) throw new Error('More than 30 tags share a timestamp. Check the export.');
    labels.push(label);
    groups.set(seconds, labels);
  }
  return [...groups].sort(([a], [b]) => a - b).map(([t, labels]) => ({ t, labels }));
}
