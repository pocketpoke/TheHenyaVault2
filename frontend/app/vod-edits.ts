import { randomUUID } from 'node:crypto';
import { closeSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { asset, loadVodFields } from './catalog';
import { dataPaths } from './data-config';
import type { VodAudit, VodEditState, VodFields } from './vod-edit-types';

type RecordingFile = { sources: Record<string, unknown>[] };
type StreamFile = {
  number: number; private?: boolean; audit?: (VodAudit & { actorId: string })[];
  pendingEdit?: { recording: string; sidecar: RecordingFile; visibility: boolean };
};
const streams = path.join(dataPaths.archiveDir, 'Streams');
const revisionFile = path.join(streams, '.vod-catalog-revision');
const recordingPattern = /^Streams\/([0-9]+ - [0-9]{2,4}-[0-9]{2}-[0-9]{2})\/(?:Twitch|YouTube)(?:\/[0-9]+)?\/([0-9]+)$/;

function optional<T>(operation: () => T, fallback: T): T {
  try { return operation(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw error;
  }
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(/* turbopackIgnore: true */ file, 'utf8'));
}

function atomicWrite(file: string, contents: string | Uint8Array) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  writeFileSync(temporary, contents, { flag: 'wx', flush: true });
  try { renameSync(temporary, file); }
  finally { optional(() => unlinkSync(temporary), undefined); }
}

function writeJson(file: string, data: object) {
  atomicWrite(file, JSON.stringify(data, null, 2) + '\n');
}

export function vodRevision() {
  return optional(() => readFileSync(/* turbopackIgnore: true */ revisionFile, 'utf8'), '');
}

function invalidateCatalog() {
  atomicWrite(revisionFile, randomUUID());
}

export function recordingStreamNumber(id: string) {
  const match = /^Streams\/(\d+) - /.exec(id);
  return match ? Number(match[1]) : 0;
}

export function vodIsPrivate(number: number) {
  if (!Number.isSafeInteger(number) || number < 1) return false;
  return optional(() => readdirSync(/* turbopackIgnore: true */ streams, { withFileTypes: true }), [])
    .some(item => {
      if (!item.isDirectory() || recordingStreamNumber('Streams/' + item.name) !== number) return false;
      const stream = optional(() => readJson<StreamFile>(path.join(streams, item.name, 'stream.json')), null);
      return Boolean(stream?.private || stream?.pendingEdit?.visibility);
    });
}

function recordingLocation(id: string) {
  const match = recordingPattern.exec(id);
  if (!match) throw new Error('Invalid recording ID.');
  const directory = path.dirname(path.join(dataPaths.archiveDir, id));
  const canonical = realpathSync(/* turbopackIgnore: true */ directory);
  const root = realpathSync(/* turbopackIgnore: true */ dataPaths.archiveDir);
  if (path.relative(root, canonical).split(path.sep).join('/') !== path.posix.dirname(id)) {
    throw new Error('Recording is outside its archive location.');
  }
  return { directory, streamFile: path.join(streams, match[1], 'stream.json'),
    file: path.join(directory, 'recording.json'), index: Number(match[2]) };
}

export function vodAudit(recording: string, before: number) {
  return (readJson<StreamFile>(recordingLocation(recording).streamFile).audit ?? [])
    .filter(entry => entry.id < before).sort((a, b) => b.id - a.id).slice(0, 51);
}

export function currentVodPrivacy(recording: string) {
  return Boolean(readJson<StreamFile>(recordingLocation(recording).streamFile).private);
}

export function uploadedThumbnailUrl(recording: string, id: string) {
  return asset('stream', path.posix.dirname(recording) + '/thumbnail-' + id + '.webp');
}

function thumbnailName(recording: string, url: string | null) {
  if (!url) return null;
  const query = new URL(url, 'http://localhost').searchParams;
  const file = query.get('path');
  if (query.get('kind') !== 'stream' || !file || path.posix.dirname(file) !== path.posix.dirname(recording)) {
    throw new Error('Thumbnail is outside its recording directory.');
  }
  return path.posix.basename(file);
}

function finishEdit(file: string, stream: StreamFile) {
  if (!stream.pendingEdit) return;
  const { pendingEdit, ...finished } = stream;
  const target = recordingLocation(pendingEdit.recording);
  if (target.streamFile !== file) throw new Error('Pending edit belongs to a different stream.');
  writeJson(target.file, pendingEdit.sidecar);
  writeJson(file, { ...finished, private: pendingEdit.visibility });
  invalidateCatalog();
}

export async function saveVodEdit(args: {
  number: number; recording: string; actor: { id: string; username: string }; expected: VodEditState;
  next?: VodEditState; thumbnail?: { id: string; bytes: Uint8Array }; undo?: number;
}) {
  const { number, recording, actor, expected, thumbnail, undo } = args;
  const location = recordingLocation(recording);
  const lock = location.streamFile + '.lock';
  let fd: number;
  try { fd = openSync(/* turbopackIgnore: true */ lock, 'wx'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return 'conflict';
    throw error;
  }
  try {
    finishEdit(location.streamFile, readJson<StreamFile>(location.streamFile));
    const stream = readJson<StreamFile>(location.streamFile);
    if (stream.number !== number) return 'missing';
    const fields = await loadVodFields(recording);
    if (!fields) return 'missing';
    const before = { fields, private: Boolean(stream.private) };
    if (JSON.stringify(before) !== JSON.stringify(expected)) return 'conflict';
    const audit = stream.audit ?? [];
    let after = args.next;
    if (undo !== undefined) {
      const entry = audit.find(item => item.id === undo && item.recording === recording);
      if (!entry) return 'missing';
      const fields = { ...before.fields };
      for (const key of Object.keys(fields) as (keyof VodFields)[]) {
        if (JSON.stringify(entry.before.fields[key]) === JSON.stringify(entry.after.fields[key])) continue;
        if (JSON.stringify(before.fields[key]) !== JSON.stringify(entry.after.fields[key])) return 'conflict';
        Object.assign(fields, { [key]: entry.before.fields[key] });
      }
      const changedPrivacy = entry.before.private !== entry.after.private;
      if (changedPrivacy && before.private !== entry.after.private) return 'conflict';
      after = { fields, private: changedPrivacy ? entry.before.private : before.private };
    }
    if (!after || JSON.stringify(before) === JSON.stringify(after)) return 'unchanged';
    const sidecar = readJson<RecordingFile>(location.file);
    const source = sidecar.sources[location.index];
    if (!source) return 'missing';
    if (thumbnail) atomicWrite(path.join(location.directory, 'thumbnail-' + thumbnail.id + '.webp'), thumbnail.bytes);
    if (before.fields.title !== after.fields.title) source.title = after.fields.title;
    if (before.fields.chatOffset !== after.fields.chatOffset) source.chat_offset_seconds = after.fields.chatOffset;
    if (before.fields.tagsOffset !== after.fields.tagsOffset) source.tags_offset_seconds = after.fields.tagsOffset;
    if (before.fields.thumbnail !== after.fields.thumbnail) {
      if (!Object.hasOwn(source, 'original_thumbnail')) source.original_thumbnail = source.thumbnail ?? null;
      source.thumbnail = thumbnailName(recording, after.fields.thumbnail);
    }
    if (JSON.stringify(before.fields.tags) !== JSON.stringify(after.fields.tags)
      || JSON.stringify(before.fields.categories) !== JSON.stringify(after.fields.categories)) {
      const originalCategories = Array.isArray(source.categories) ? source.categories : [];
      if (!source.annotations_from && !source.shared_annotations) {
        source.shared_annotations = { tags: source.tags ?? [], categories: originalCategories };
      }
      source.categories = after.fields.categories.map(name => originalCategories.find(item => item.name === name) ?? { name });
      source.tags = after.fields.tags;
      delete source.annotations_from;
    }
    const id = audit.reduce((max, entry) => Math.max(max, entry.id), 0) + 1;
    const staged = { ...stream, private: before.private || after.private,
      audit: [...audit, { id, recording, actor: actor.username, actorId: actor.id, at: Date.now(), before, after, undone: undo ?? null }],
      pendingEdit: { recording, sidecar, visibility: after.private } };
    writeJson(location.streamFile, staged);
    invalidateCatalog();
    finishEdit(location.streamFile, staged);
    return 'updated';
  } finally {
    closeSync(fd);
    unlinkSync(lock);
  }
}
