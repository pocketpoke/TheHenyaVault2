'use client';

import { Alert, Button, FileInput, Group, Modal, TextInput } from '@mantine/core';
import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Annotation } from './catalog';
import { importCommunityTags, inferTagStart, readTagExport } from './tag-import';

export function TagImportDialog({ tags, twitchUrl, onImport }: {
  tags: Annotation[]; twitchUrl?: string | null; onImport: (tags: Annotation[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [entries, setEntries] = useState<ReturnType<typeof readTagExport>>();
  const [start, setStart] = useState('');
  const [inferred, setInferred] = useState(false);
  const [error, setError] = useState('');
  const [url, setUrl] = useState(twitchUrl ?? '');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupStatus, setLookupStatus] = useState('');
  const selection = useRef(0);

  function close() {
    selection.current++;
    setOpen(false);
    setFile(null);
    setEntries(undefined);
    setStart('');
    setError('');
    setInferred(false);
    setLookingUp(false);
    setLookupStatus('');
  }

  async function lookup(link: string, request: number) {
    setLookingUp(true);
    setLookupStatus('');
    try {
      const response = await fetch('/api/vod-admin/twitch-start?' + new URLSearchParams({ url: link }));
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not look up this VOD.');
      if (request !== selection.current) return;
      setStart(result.startedAt);
      setInferred(false);
      setLookupStatus('Start time found on Twitch.');
    } catch (failure) {
      if (request === selection.current) setLookupStatus(failure instanceof Error ? failure.message : 'Twitch lookup failed.');
    } finally {
      if (request === selection.current) setLookingUp(false);
    }
  }

  async function choose(value: File | null) {
    const request = ++selection.current;
    setFile(value);
    setEntries(undefined);
    setError('');
    setStart('');
    setInferred(false);
    setLookingUp(false);
    setLookupStatus('');
    if (!value) return;
    try {
      if (value.size > 2 * 1024 * 1024) throw new Error('Choose a JSON file smaller than 2 MB.');
      const imported = readTagExport(await value.text());
      if (request !== selection.current) return;
      const suggested = inferTagStart(imported, tags);
      setEntries(imported);
      setStart(suggested);
      setInferred(Boolean(suggested));
      if (url.trim()) void lookup(url.trim(), request);
    } catch (failure) {
      if (request === selection.current) setError(failure instanceof Error ? failure.message : 'Could not read the export.');
    }
  }

  return <>
    <Button type="button" size="xs" variant="default" leftSection={<Upload size={15} />}
      onClick={() => { setUrl(twitchUrl ?? ''); setOpen(true); }}>Import JSON</Button>
    <Modal opened={open} onClose={close} title="Import community tags" centered>
      <FileInput label="Tag export" placeholder="Choose a JSON file" accept=".json,application/json"
        value={file} onChange={value => { void choose(value); }} clearable />
      <TextInput mt="md" label="Twitch VOD link" placeholder="https://www.twitch.tv/videos/…"
        value={url} disabled={lookingUp} onChange={event => { setUrl(event.currentTarget.value); setLookupStatus(''); }} />
      <Button type="button" variant="default" size="xs" mt="xs" loading={lookingUp} disabled={!url.trim()}
        onClick={() => { void lookup(url.trim(), selection.current); }}>Look up start time</Button>
      {lookupStatus && <p className="muted" role="status">{lookupStatus}</p>}
      {entries && <TextInput mt="md" label="Recording start time" placeholder="2026-09-15T22:49:45Z"
        description={inferred ? 'Estimated from matching tags. Verify the start time before importing.'
          : 'Enter the start time with a time zone, such as 2026-09-15T22:49:45Z.'}
        value={start} disabled={lookingUp} onChange={event => { setStart(event.currentTarget.value); setInferred(false); setError(''); }} />}
      {entries && <p className="muted">{entries.length} active tags will replace the current draft. Save changes to apply the import.</p>}
      {error && <Alert color="red" role="alert" mt="sm">{error}</Alert>}
      <Group justify="flex-end" mt="md">
        <Button type="button" variant="default" onClick={close}>Cancel</Button>
        <Button type="button" disabled={lookingUp || !entries || !start.trim()} onClick={() => {
          if (!entries) return;
          try { onImport(importCommunityTags(entries, start)); close(); }
          catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not import tags.'); }
        }}>Replace draft</Button>
      </Group>
    </Modal>
  </>;
}
