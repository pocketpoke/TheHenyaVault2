import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { NextRequest } from 'next/server';
import { asset, loadRecordingSource, loadVodFields } from '../../catalog';
import { resolveDiscordEmojiIds } from '../../discord-emojis';
import { administratorMutation, vodAdministrator } from '../../vod-access';
import { currentVodPrivacy, recordingStreamNumber, saveVodEdit, uploadedThumbnailUrl, vodAudit } from '../../vod-edits';
import type { VodEditState, VodFields } from '../../vod-edit-types';

const reply = (data: object, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const uploadLimit = 8 * 1024 * 1024;

async function originalThumbnail(recording: string) {
  const entry = await loadRecordingSource(recording);
  const source = entry?.source;
  const name = source && (source.original_thumbnail === undefined ? source.thumbnail : source.original_thumbnail);
  return name ? asset('stream', recording.slice(0, recording.lastIndexOf('/')) + '/' + name) : null;
}

function validatedFields(value: VodFields, thumbnail: string | null): VodFields | null {
  const validText = (input: unknown, limit: number) => typeof input === 'string' && input.trim().length > 0 && input.length <= limit;
  if (!value || !validText(value.title, 500) || !Array.isArray(value.categories) || value.categories.length > 100
    || value.categories.some(name => !validText(name, 150))
    || !Number.isFinite(value.chatOffset) || Math.abs(value.chatOffset) > 86400
    || !Number.isFinite(value.tagsOffset) || Math.abs(value.tagsOffset) > 86400
    || !Array.isArray(value.tags) || value.tags.length > 2000
    || value.tags.some(tag => !tag || !Number.isFinite(tag.t) || tag.t < 0 || tag.t > 604800
      || !Array.isArray(tag.labels) || !tag.labels.length || tag.labels.length > 30
      || tag.labels.some(label => !validText(label, 2000)))) return null;
  return { title: value.title.trim(), categories: [...new Set(value.categories.map(name => name.trim()))],
    tags: value.tags.map(tag => ({ t: tag.t, labels: tag.labels.map(label => label.trim()) })).sort((a, b) => a.t - b.t),
    chatOffset: value.chatOffset, tagsOffset: value.tagsOffset, thumbnail };
}

export async function GET(request: Request) {
  if (!await vodAdministrator()) return reply({ error: 'Administrator access is required.' }, 403);
  const query = new URL(request.url).searchParams;
  const recording = query.get('recording') ?? '';
  const number = recordingStreamNumber(recording);
  const fields = number ? await loadVodFields(recording) : null;
  if (!fields) return reply({ error: 'Recording not found.' }, 404);
  const before = Number(query.get('before') ?? Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(before) || before < 1) return reply({ error: 'Invalid audit page.' }, 400);
  const history = vodAudit(recording, before);
  return reply({ state: { fields, private: currentVodPrivacy(recording) }, originalThumbnail: await originalThumbnail(recording),
    emojiIds: resolveDiscordEmojiIds(fields.tags.flatMap(tag => tag.labels)),
    history: history.slice(0, 50), next: history.length > 50 ? history[49].id : null });
}

export async function POST(request: NextRequest) {
  const actor = await administratorMutation(request);
  if (!actor) return reply({ error: 'Administrator access is required.' }, 403);
  if (Number(request.headers.get('content-length')) > uploadLimit + 1024 * 1024) return reply({ error: 'Upload too large.' }, 413);
  const form = await request.formData().catch(() => null);
  if (!form) return reply({ error: 'Invalid VOD edit.' }, 400);
  const recording = String(form.get('recording') ?? '');
  const number = recordingStreamNumber(recording);
  if (!number || !await loadRecordingSource(recording)) return reply({ error: 'Recording not found.' }, 404);
  let expected: VodEditState, draft: VodEditState;
  try {
    expected = JSON.parse(String(form.get('expected')));
    draft = JSON.parse(String(form.get('draft')));
  } catch { return reply({ error: 'Invalid VOD edit.' }, 400); }
  if (!expected || typeof expected.private !== 'boolean' || !expected.fields) return reply({ error: 'Invalid revision.' }, 400);
  const undo = form.has('undo') ? Number(form.get('undo')) : undefined;
  if (undo !== undefined && (!Number.isSafeInteger(undo) || undo < 1)) return reply({ error: 'Invalid audit entry.' }, 400);
  let thumbnail: { id: string; bytes: Uint8Array } | undefined;
  const upload = form.get('thumbnail');
  if (undo === undefined && upload instanceof File && upload.size > 0) {
    if (upload.size > uploadLimit) return reply({ error: 'Choose an image smaller than 8 MB.' }, 413);
    try {
      const input = sharp(Buffer.from(await upload.arrayBuffer()), { limitInputPixels: 24_000_000 });
      const { format } = await input.metadata();
      if (!format || !['jpeg', 'png', 'webp', 'avif', 'heif', 'gif'].includes(format)) throw new Error('Unsupported image');
      const bytes = await input.rotate().resize({ width: 1280, height: 720, fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
      thumbnail = { id: createHash('sha256').update(bytes).digest('hex'), bytes };
    } catch { return reply({ error: 'Choose a supported image file.' }, 400); }
  }
  let next: VodEditState | undefined;
  if (undo === undefined) {
    const image = thumbnail ? uploadedThumbnailUrl(recording, thumbnail.id)
      : form.get('resetThumbnail') === '1' ? await originalThumbnail(recording) : expected.fields.thumbnail;
    const fields = validatedFields(draft?.fields, image);
    if (!fields || typeof draft?.private !== 'boolean') return reply({ error: 'Check the title, categories, offsets, and tag timestamps.' }, 400);
    next = { fields, private: draft.private };
  }
  const confirmedActor = await vodAdministrator();
  if (confirmedActor?.id !== actor.id) return reply({ error: 'Administrator access is required.' }, 403);
  const result = await saveVodEdit({ number, recording, actor, expected, next, thumbnail, undo });
  if (result === 'conflict') return reply({ error: 'These values changed since you opened the editor. Reload the edit before continuing.' }, 409);
  if (result === 'missing') return reply({ error: 'Audit entry not found.' }, 404);
  return reply({ ok: true });
}
