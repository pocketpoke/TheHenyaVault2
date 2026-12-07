'use client';

import { Alert, Button, FileInput, Group, Modal, SegmentedControl, Select, Stack, Switch, TextInput } from '@mantine/core';
import { Music2, Pencil, Save, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { musicEditorCatalog } from './music-editor-store';
import { songsAndCovers } from './music-releases';

type Catalog = Awaited<ReturnType<typeof musicEditorCatalog>>;
const newEntry = '/';

function MusicForm({ catalog, close }: { catalog: Catalog; close: () => void }) {
  const router = useRouter();
  const [kind, setKind] = useState('karaoke');
  const [previous, setPrevious] = useState('');
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [upload, setUpload] = useState<File | null>(null);
  const [hidden, setHidden] = useState(false);
  const [youtube, setYoutube] = useState('');
  const [releaseKind, setReleaseKind] = useState('Cover');
  const [collaborators, setCollaborators] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const karaoke = kind === 'karaoke';

  function selectEntry(id: string, section: string) {
    const track = section === 'karaoke' ? catalog.karaoke.find(entry => entry.folder === id) : undefined;
    const release = section === 'release' ? catalog.releases.find(entry => entry.videoId === id) : undefined;
    setPrevious(id);
    setTitle(track?.song ?? release?.title ?? '');
    setArtist(track?.artist ?? '');
    setUpload(null);
    setHidden(Boolean(track?.hidden));
    setYoutube(release ? 'https://www.youtube.com/watch?v=' + release.videoId : '');
    setReleaseKind(release?.kind ?? 'Cover');
    setCollaborators(release?.collaborators ?? '');
    setError('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (karaoke && !previous && !upload) {
      setError('Choose an MP4 video to upload.');
      return;
    }
    if (upload && upload.size > 2 * 1024 ** 3) {
      setError('Upload an MP4 up to 2 GB.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const details = JSON.stringify({ revision: catalog.revision, kind, previous, title, artist,
        hidden, youtube, releaseKind, collaborators });
      const response = await fetch('/api/music', upload
        ? { method: 'POST', headers: { 'Content-Type': 'video/mp4', 'X-Karaoke-Details': encodeURIComponent(details) }, body: upload }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: details });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      close();
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The music entry could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return <form className="model-editor-form" onSubmit={save} aria-busy={saving}>
    <div className="model-editor-panels">
      <section className="model-editor-panel">
        <Stack gap="sm">
          <SegmentedControl fullWidth aria-label="Music section" value={kind} disabled={saving}
            data={[{ value: 'karaoke', label: 'Karaoke' }, { value: 'release', label: songsAndCovers }]}
            onChange={section => { setKind(section); selectEntry('', section); }} />
          <Select label="Catalog entry" searchable allowDeselect={false} value={previous || newEntry} disabled={saving}
            data={[{ value: newEntry, label: 'Add new entry' }, ...(karaoke
              ? catalog.karaoke.map(entry => ({ value: entry.folder, label: (entry.song || entry.folder) + (entry.hidden ? ' (hidden)' : '') }))
              : catalog.releases.map(entry => ({ value: entry.videoId, label: entry.title })))]}
            onChange={id => selectEntry(id === newEntry ? '' : id ?? '', kind)} />
        </Stack>
      </section>
      <section className="model-editor-panel">
        <h3>{previous ? 'Entry details' : karaoke ? 'New karaoke track' : 'New song or cover'}</h3>
        <div className="model-editor-fields">
          <TextInput label="Title" required maxLength={200} value={title} onChange={event => setTitle(event.currentTarget.value)} />
          {karaoke ?
            <TextInput label="Original artist" required maxLength={200} value={artist} onChange={event => setArtist(event.currentTarget.value)} />
          : <>
            <Select label="Release type" required allowDeselect={false} data={['Cover', 'Original song']}
              value={releaseKind} onChange={value => { if (value) setReleaseKind(value); }} />
            <TextInput label="YouTube link or video ID" required maxLength={500} value={youtube}
              onChange={event => setYoutube(event.currentTarget.value)} />
            <TextInput label="Collaborators" maxLength={300} value={collaborators}
              onChange={event => setCollaborators(event.currentTarget.value)} />
          </>}
        </div>
        {karaoke && <Stack mt="md" gap="md">
          <FileInput label={previous ? 'Replace Karaoke video' : 'Karaoke video'} withAsterisk={!previous}
            placeholder="Choose an MP4 video" leftSection={<Upload size={16} aria-hidden="true" />}
            accept="video/mp4,.mp4" clearable disabled={saving} value={upload} onChange={setUpload} />
          <Switch label="Hide from the music catalog" checked={hidden}
            onChange={event => setHidden(event.currentTarget.checked)} />
        </Stack>}
      </section>
    </div>
    <div className="model-editor-footer">
      {error && <Alert color="red" role="alert">{error}</Alert>}
      {saving && upload && <p role="status" className="muted">Uploading video and preparing audio and thumbnail…</p>}
      <Group justify="flex-end">
        <Button type="button" variant="default" onClick={close} disabled={saving}>Cancel</Button>
        <Button type="submit" loading={saving} leftSection={<Save size={16} />}>{previous ? 'Save changes' : 'Add entry'}</Button>
      </Group>
    </div>
  </form>;
}

function MusicEditor({ close }: { close: () => void }) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/music', { cache: 'no-store', signal: controller.signal }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setCatalog(result);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'The music catalog could not be loaded.');
    });
    return () => controller.abort();
  }, []);
  if (catalog) return <MusicForm catalog={catalog} close={close} />;
  return <div className="model-editor-panels">{error
    ? <Alert color="red" role="alert">{error}</Alert>
    : <p role="status">Loading music catalog…</p>}</div>;
}

export function MusicEditorButton() {
  const [opened, setOpened] = useState(false);
  const close = () => setOpened(false);
  return <>
    <Button variant="light" leftSection={<Pencil size={15} />} onClick={() => setOpened(true)}>Edit music</Button>
    <Modal opened={opened} onClose={close} title={<Group gap="xs" className="music-editor-title">
      <Music2 size={18} aria-hidden="true" /> Music editor
    </Group>} size={780} classNames={{ content: 'model-editor-dialog', body: 'model-editor-body' }} closeOnClickOutside={false}>
      {opened && <MusicEditor close={close} />}
    </Modal>
  </>;
}
