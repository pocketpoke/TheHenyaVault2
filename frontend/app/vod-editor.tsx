'use client';

import { Alert, Button, Checkbox, FileInput, Group, NumberInput, Select, Textarea, TextInput } from '@mantine/core';
import { ArrowLeft, Image as ImageIcon, Plus, Save, Trash2, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Stream } from './catalog';
import type { VodAudit, VodEditState, VodFields } from './vod-edit-types';
import type { DiscordEmojiIds } from './discord-emojis';
import { VodOffsetPreview } from './vod-offset-preview';
import { TagImportDialog } from './tag-import-dialog';
import { YoutubeVodImport } from './youtube-vod-import';

const fieldNames: Record<keyof VodFields, string> = {
  title: 'Title', categories: 'Categories', tags: 'Community tags', chatOffset: 'Chat offset',
  tagsOffset: 'Community tag offset', thumbnail: 'Thumbnail',
};
type EditResponse = { state: VodEditState; history: VodAudit[]; next: number | null; originalThumbnail: string | null; emojiIds: DiscordEmojiIds };

async function getEdit(recording: string, before?: number, signal?: AbortSignal): Promise<EditResponse> {
  const query = new URLSearchParams({ recording });
  if (before) query.set('before', String(before));
  const response = await fetch('/api/vod-admin?' + query, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('The editing data could not be loaded.');
  return response.json();
}

export function VodEditor({ stream, initialRecording, initialTime, useWatchSample, onClose }: {
  stream: Stream; initialRecording: string; initialTime: number; useWatchSample: boolean; onClose: () => void;
}) {
  const router = useRouter();
  const [recording, setRecording] = useState(initialRecording);
  const [data, setData] = useState<EditResponse>();
  const [draft, setDraft] = useState<VodEditState>();
  const [categories, setCategories] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string>();
  const [resetThumbnail, setResetThumbnail] = useState(false);
  const [youtubeThumbnailUrl, setYoutubeThumbnailUrl] = useState('');
  const [fetchingThumbnail, setFetchingThumbnail] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const sources = stream.recordings.map((item, index) => ({
    value: item.id, label: `${item.platform}${item.part !== null ? ' · Part ' + item.part : ''} · ${item.title} (${index + 1})`,
  }));
  const sourceLabel = (id: string) => sources.find(source => source.value === id)?.label ?? id;
  const source = stream.recordings.find(item => item.id === recording);
  const twitchSource = stream.recordings.find(item => item.platform === 'Twitch' && item.vodId === source?.vodId
    && item.part === source.part);
  const linkedYoutube = source?.platform === 'YouTube' ? source.source : stream.recordings.find(item =>
    item.platform === 'YouTube' && item.vodId === source?.vodId && item.part === source?.part)?.source;
  const thumbnail = file ? filePreview : resetThumbnail ? data?.originalThumbnail : draft?.fields.thumbnail;

  useEffect(() => {
    if (!file) { setFilePreview(undefined); return; }
    const url = URL.createObjectURL(file);
    setFilePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const controller = new AbortController();
    setData(undefined);
    setDraft(undefined);
    setFile(null);
    setResetThumbnail(false);
    setYoutubeThumbnailUrl('');
    setError('');
    getEdit(recording, undefined, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setData(result);
      setDraft(result.state);
      setCategories(result.state.fields.categories.join('\n'));
    }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [recording, reload]);

  function setField<K extends keyof VodFields>(key: K, value: VodFields[K]) {
    setDraft(current => current && ({ ...current, fields: { ...current.fields, [key]: value } }));
  }

  async function fetchYoutubeThumbnail() {
    const url = youtubeThumbnailUrl.trim() || linkedYoutube;
    if (!url || fetchingThumbnail) return;
    setFetchingThumbnail(true);
    setError('');
    try {
      const response = await fetch('/api/vod-admin/youtube?' + new URLSearchParams({ thumbnail: url }));
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error ?? 'The YouTube thumbnail could not be fetched.');
      }
      setFile(new File([await response.blob()], 'youtube-thumbnail.webp', { type: 'image/webp' }));
      setResetThumbnail(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The YouTube thumbnail could not be fetched.');
    } finally { setFetchingThumbnail(false); }
  }

  async function submit(undo?: VodAudit) {
    if (!data || !draft || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const id = undo?.recording ?? recording;
      const expected = id === recording ? data.state : (await getEdit(id)).state;
      const payload = new FormData();
      payload.set('recording', id);
      payload.set('expected', JSON.stringify(expected));
      if (undo) payload.set('undo', String(undo.id));
      else {
        payload.set('draft', JSON.stringify({ ...draft, fields: { ...draft.fields, categories: categories.split('\n').map(value => value.trim()).filter(Boolean) } }));
        if (file) payload.set('thumbnail', file);
        if (resetThumbnail) payload.set('resetThumbnail', '1');
      }
      const response = await fetch('/api/vod-admin', { method: 'POST', body: payload });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? 'The edit could not be saved.');
      setNotice(undo ? 'Selected change undone.' : 'Changes saved.');
      setReload(value => value + 1);
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The edit could not be saved.');
    } finally { setBusy(false); }
  }

  async function older() {
    if (!data?.next || busy) return;
    setBusy(true);
    try {
      const page = await getEdit(recording, data.next);
      setData({ ...data, history: [...data.history, ...page.history], next: page.next });
    } catch { setError('Older changes could not be loaded.'); }
    finally { setBusy(false); }
  }

  const changed = draft && data && (JSON.stringify(draft) !== JSON.stringify(data.state)
    || categories !== data.state.fields.categories.join('\n') || file || resetThumbnail);
  function mayDiscard() {
    return !changed || window.confirm('Discard your unsaved VOD edits?');
  }

  return <div className="vod-editor">
    <Button variant="subtle" size="compact-sm" leftSection={<ArrowLeft size={16} />} disabled={busy}
      onClick={() => { if (mayDiscard()) onClose(); }}>Back to VOD</Button>
    <header className="vod-editor-header">
      <div><h1>Edit VOD</h1><p className="muted">Stream {stream.number}</p></div>
      <Group gap="sm">
        {changed && <span className="vod-editor-unsaved" role="status">Unsaved changes</span>}
        <Button type="submit" form="vod-edit-form" loading={busy} disabled={!changed}
          leftSection={<Save size={16} aria-hidden="true" />}>Save changes</Button>
      </Group>
    </header>
    {error && <Alert color="red" role="alert" mt="sm">{error} <Button variant="subtle" size="compact-xs"
      onClick={() => { if (mayDiscard()) setReload(value => value + 1); }}>Reload saved values</Button></Alert>}
    {notice && <Alert role="status" mt="sm">{notice}</Alert>}
    <form id="vod-edit-form" className="vod-edit-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="vod-edit-column vod-edit-sidebar">
        <section className="vod-edit-section vod-edit-recording" aria-label="Recording details">
          <h2>Recording details</h2>
          <Select label="Recording" data={sources} value={recording} allowDeselect={false} disabled={busy || fetchingThumbnail}
            onChange={value => { if (value && mayDiscard()) { setNotice(''); setRecording(value); } }} />
          {draft && <>
            <TextInput label="Title" required maxLength={500} value={draft.fields.title}
              onChange={event => setField('title', event.currentTarget.value)} />
            <Textarea label="Categories" description="One category per line" minRows={3} autosize value={categories}
              onChange={event => setCategories(event.currentTarget.value)} />
          </>}
        </section>
        <YoutubeVodImport stream={stream.number} recording={source?.platform === 'Twitch' ? source.id : undefined}
          twitchPart={source?.platform === 'Twitch' ? source.part : null} disabled={busy} />
        {draft && <>
        <section className="vod-edit-section vod-edit-thumbnail-panel" aria-labelledby="vod-thumbnail-heading">
          <h2 id="vod-thumbnail-heading">Thumbnail</h2>
          <div className="vod-thumbnail-settings">
            <div className="vod-edit-thumbnail">
              {thumbnail ? <img src={thumbnail} alt="Thumbnail preview" /> : <ImageIcon size={25} aria-hidden="true" />}
            </div>
            <div className="vod-thumbnail-controls">
              <FileInput label="Replace thumbnail" placeholder="Choose an image" description="PNG, JPG, WebP, AVIF, or GIF, up to 8 MB"
                leftSection={<Upload size={16} aria-hidden="true" />} accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
                value={file} onChange={value => { setFile(value); if (value) setResetThumbnail(false); }} clearable />
              <TextInput label="YouTube video URL" placeholder={linkedYoutube ? 'Use linked YouTube video' : 'Paste a YouTube video link'}
                value={youtubeThumbnailUrl} maxLength={500} onChange={event => setYoutubeThumbnailUrl(event.currentTarget.value)}
                onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
              <Button type="button" size="compact-sm" variant="light" loading={fetchingThumbnail}
                disabled={busy || !(youtubeThumbnailUrl.trim() || linkedYoutube)} onClick={() => void fetchYoutubeThumbnail()}>Fetch from YouTube</Button>
              <Checkbox label="Restore original thumbnail" checked={resetThumbnail}
                disabled={!file && !resetThumbnail && draft.fields.thumbnail === data?.originalThumbnail}
                onChange={event => { setResetThumbnail(event.currentTarget.checked); setFile(null); }} />
            </div>
          </div>
        </section>
        <section className="vod-edit-section vod-edit-visibility" aria-label="Visibility">
          <h2>Visibility</h2>
          <Checkbox label="Private VOD" description="Hide this stream and all its recordings from viewers who aren’t administrators."
            checked={draft.private} onChange={event => setDraft({ ...draft, private: event.currentTarget.checked })} />
        </section>
        </>}
      </div>
      <div className="vod-edit-column vod-edit-workspace">
        {draft ? <>
        <section className="vod-edit-section vod-edit-preview" aria-labelledby="vod-offset-heading">
          <h2 id="vod-offset-heading">Replay timing</h2>
          {source && data && <VodOffsetPreview key={recording} recording={source} fields={draft.fields} emojiIds={data.emojiIds}
            initialTime={recording === initialRecording ? initialTime : 0}
            sample={useWatchSample && stream.number === 813 && source.part === null} />}
          <div className="vod-offset-inputs">
            <NumberInput label="Chat offset (seconds)" value={draft.fields.chatOffset}
              onChange={value => setField('chatOffset', Number(value))} />
            <NumberInput label="Community tag offset (seconds)" value={draft.fields.tagsOffset}
              onChange={value => setField('tagsOffset', Number(value))} />
          </div>
          <p className="muted">Positive offsets move chat or tags later. Changes appear in the preview as you edit.</p>
        </section>
        <section className="vod-edit-section vod-edit-tags-panel" aria-label="Community tags">
          <Group justify="space-between">
            <h2>Community tags <span className="vod-tag-count">{draft.fields.tags.length}</span></h2>
            <Group gap="xs">
            <TagImportDialog key={recording} tags={draft.fields.tags} twitchUrl={twitchSource?.source}
              onImport={tags => setField('tags', tags)} />
            <Button size="xs" type="button" variant="light" leftSection={<Plus size={15} />}
                onClick={() => setField('tags', [...draft.fields.tags, { t: 0, labels: [''] }])}>Add tag</Button>
              <Button size="xs" type="button" variant="default" disabled={!draft.fields.tags.length}
                onClick={() => setField('tags', [])}>Clear tags</Button>
            </Group>
          </Group>
          {!draft.fields.tags.length && <p className="muted">No community tags for this recording.</p>}
          {draft.fields.tags.length > 0 && <div className="vod-edit-tags">{draft.fields.tags.map((tag, index) => {
            const update = (value: typeof tag) => setField('tags', draft.fields.tags.map((item, i) => i === index ? value : item));
            return <div className="vod-edit-tag" key={index}>
              <NumberInput label="Timestamp (seconds)" min={0} value={tag.t} onChange={value => update({ ...tag, t: Number(value) })} />
              <div>{tag.labels.map((label, i) => <Group key={i} align="end" wrap="nowrap" gap="xs">
                <Textarea label={`Tag text ${i + 1}`} value={label} required className="vod-edit-tag-text"
                  onChange={event => update({ ...tag, labels: tag.labels.map((text, j) => i === j ? event.currentTarget.value : text) })} />
                {tag.labels.length > 1 && <Button size="xs" variant="subtle" aria-label="Remove label" onClick={() =>
                  update({ ...tag, labels: tag.labels.filter((_, j) => i !== j) })}><Trash2 size={14} /></Button>}
              </Group>)}
                <Button size="compact-xs" variant="subtle" onClick={() => update({ ...tag, labels: [...tag.labels, ''] })}>Add label</Button>
              </div>
              <Button size="xs" variant="subtle" color="red" aria-label={`Remove tag ${index + 1}`}
                onClick={() => setField('tags', draft.fields.tags.filter((_, i) => i !== index))}><Trash2 size={15} /></Button>
            </div>;
          })}</div>}
        </section>
        </> : !error && <p className="muted vod-edit-preview" role="status">Loading recording…</p>}
      </div>
    </form>
    {data && <section className="vod-edit-history" aria-label="Audit history">
      <h2>Audit history</h2>
      {!data.history.length && <p className="muted">No edits recorded.</p>}
      {data.history.map(entry => <details key={entry.id}>
        <summary>{entry.actor} · {new Date(entry.at).toLocaleString()} · {entry.undone ? `Undid #${entry.undone}` : `Edit #${entry.id}`}</summary>
        <p className="muted">{sourceLabel(entry.recording)}</p>
        {entry.before.private !== entry.after.private && <p>Visibility: {entry.before.private ? 'Private' : 'Public'} → {entry.after.private ? 'Private' : 'Public'}</p>}
        {Object.entries(fieldNames).map(([name, label]) => {
          const before = JSON.stringify(entry.before.fields[name]);
          const after = JSON.stringify(entry.after.fields[name]);
          return before === after ? null : <div key={name}><strong>{label}</strong><pre>Before: {before}{'\n'}After: {after}</pre></div>;
        })}
        <Button variant="default" size="xs" disabled={busy} onClick={() => {
          if (mayDiscard() && window.confirm(`Undo audit entry #${entry.id}?`)) void submit(entry);
        }}>Undo this change</Button>
      </details>)}
      {data.next && <Button variant="subtle" size="xs" disabled={busy} onClick={older}>Load older changes</Button>}
    </section>}
  </div>;
}
