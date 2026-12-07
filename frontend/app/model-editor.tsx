'use client';

import { Alert, Button, FileInput, Group, Modal, Select, Stack, Textarea, TextInput } from '@mantine/core';
import { History, Image, List, Pencil, Plus, Save, Trash2, Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Model } from './catalog';

const formats = ['Live2D', '3D'];
const editorSections = [
  { id: 'details', label: 'Details', icon: List },
  { id: 'artwork', label: 'Showcase', icon: Image },
  { id: 'credits', label: 'Credits', icon: Users },
  { id: 'history', label: 'History', icon: History },
];
const showcaseCategories = ['Accessories', 'Chibis', 'Expressions', 'Hair', 'Outfit', 'Poses'];
const accept = 'image/png,image/jpeg,image/webp,image/gif,image/avif';
const asSlug = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function ArtworkPreview({ file, savedPath, alt }: { file: File | null; savedPath?: string; alt: string }) {
  const [preview, setPreview] = useState<{ file: File; url: string }>();
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const src = preview?.file === file ? preview.url
    : savedPath ? '/assets?' + new URLSearchParams({ kind: 'models', path: savedPath }) : undefined;
  return <div className="model-editor-artwork-preview">
    {src ? <img src={src} alt={alt} loading={file ? 'eager' : 'lazy'} /> : <span>No artwork selected</span>}
  </div>;
}

function EditorRows<T>({ title, items, onChange, blank, fields, addLabel = 'Add entry', gallery }: {
  title: string; items: T[]; onChange: (items: T[]) => void; blank: () => T;
  fields: (item: T, update: (patch: Partial<T>) => void) => ReactNode;
  addLabel?: string; gallery?: boolean;
}) {
  return <section>
    <Group justify="space-between" mb="xs">
      <h3>{title}</h3>
      <Button type="button" size="xs" variant="light" leftSection={<Plus size={14} />}
        disabled={items.length >= 100} onClick={() => onChange([...items, blank()])}>{addLabel}</Button>
    </Group>
    <div className={gallery ? 'model-editor-gallery' : 'model-editor-rows'}>{items.map((item, index) => <div className="model-editor-row" key={index}>
      {fields(item, patch => onChange(items.map((current, row) => row === index ? { ...current, ...patch } : current)))}
      <Button type="button" size="xs" variant="subtle" color="red" leftSection={<Trash2 size={14} />}
        onClick={() => onChange(items.filter((_, row) => row !== index))}>Remove entry</Button>
    </div>)}</div>
  </section>;
}

function HistoryFields({ items, onChange, title }: {
  items: Model['history']; onChange: (items: Model['history']) => void; title: string;
}) {
  return <EditorRows title={title} items={items} onChange={onChange} addLabel="Add change" blank={() => ({ date: '', description: '' })}
    fields={(row, update) => <>
      <TextInput label="Date" required value={row.date} onChange={event => update({ date: event.currentTarget.value })} />
      <Textarea label="Changes" description="One change per line" required autosize minRows={2}
        value={row.description} onChange={event => update({ description: event.currentTarget.value })} />
    </>} />;
}

function ModelForm({ model, close }: { model?: Model; close: () => void }) {
  const router = useRouter();
  const panels = useRef<HTMLDivElement>(null);
  const [name, setName] = useState(model ? (model.editor_revision ? model.name : model.dir_name || model.name) : '');
  const [slug, setSlug] = useState(model?.slug ?? '');
  const [released, setReleased] = useState(model?.released ?? '');
  const [type, setType] = useState(model?.type ?? '');
  const [debut, setDebut] = useState(model?.debut_vod ?? '');
  const [image, setImage] = useState<File | null>(null);
  const [credits, setCredits] = useState(model?.credits ?? []);
  const [updates, setUpdates] = useState(model?.updates ?? []);
  const [history, setHistory] = useState(model?.history ?? []);
  const [toggles, setToggles] = useState((model?.toggles ?? []).map(row => ({ ...row, upload: null as File | null })));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const categories = [...new Set([...showcaseCategories, ...(model?.toggles.map(row => row.category) ?? [])])].sort();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    const body = new FormData();
    body.set('model', JSON.stringify({
      create: !model, slug: slug || asSlug(name), revision: model?.editor_revision ?? '',
      name, released, type, debut_vod: debut, updates, history,
      credits: credits.map(row => ({ ...row, url: row.url ?? '' })),
      toggles: toggles.map(({ upload, filename, category, label }) => ({
        filename, category, label: label || (upload ? upload.name.replace(/\.[^.]+$/, '') : ''),
      })),
    }));
    if (image) body.set('artwork', image);
    toggles.forEach(({ upload }, index) => { if (upload) body.set('toggle-' + index, upload); });
    try {
      const response = await fetch('/api/models', { method: 'POST', body });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      close();
      if (!model) router.push('/models/' + encodeURIComponent(data.slug));
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The model could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return <form className="model-editor-form" onSubmit={save} aria-busy={saving}>
    <nav className="model-editor-nav" aria-label="Model editor sections">
      {editorSections.map(({ id, label, icon: Icon }) => <Button key={id} type="button" variant="subtle"
        size="compact-sm" leftSection={<Icon size={15} />} onClick={() => {
          const panel = panels.current?.querySelector<HTMLElement>(`[data-editor-section="${id}"]`);
          panel?.scrollIntoView({ block: 'start' });
          panel?.focus({ preventScroll: true });
        }}>{label}</Button>)}
    </nav>
    <div className="model-editor-panels" ref={panels}>
      <section className="model-editor-panel model-editor-overview" data-editor-section="details" tabIndex={-1} aria-label="Model details">
        <div>
          <h3>Details</h3>
          <div className="model-editor-fields">
            <TextInput label="Name" required maxLength={200} value={name} onChange={event => setName(event.currentTarget.value)} />
            <TextInput label="URL slug" disabled={Boolean(model)} placeholder={asSlug(name)} maxLength={80}
              value={slug} onChange={event => setSlug(event.currentTarget.value)} />
            <Select label="Model type" clearable data={[...new Set([...formats, ...(model?.type ? [model.type] : [])])]}
              value={type || null} onChange={value => setType(value ?? '')} />
            <TextInput label="Release date" placeholder="YYYY-MM-DD" maxLength={80} value={released}
              onChange={event => setReleased(event.currentTarget.value)} />
            <TextInput label="Debut VOD" placeholder="Stream ID" maxLength={80} value={debut}
              onChange={event => setDebut(event.currentTarget.value)} />
          </div>
        </div>
        <div className="model-editor-default-art">
          <h3>Default artwork</h3>
          <ArtworkPreview file={image} savedPath={model?.image ? model.dir_name + '/' + model.image : undefined}
            alt="Default model artwork preview" />
          <FileInput label={model?.image ? 'Replace default artwork' : 'Default artwork'} accept={accept} clearable
            placeholder={model?.image || 'Choose an image'} value={image} onChange={setImage} />
        </div>
      </section>
      <div className="model-editor-panel" data-editor-section="artwork" tabIndex={-1} role="group" aria-label="Showcase artwork">
        <EditorRows title="Showcase artwork" addLabel="Add artwork" gallery items={toggles} onChange={setToggles}
          blank={() => ({ category: '', filename: '', label: '', upload: null })}
          fields={(row, update) => <div className="model-editor-artwork">
            <ArtworkPreview file={row.upload} savedPath={row.imagePath} alt={row.label || row.filename || 'Showcase artwork preview'} />
            <Stack gap="xs">
              <Select label="Category" required data={categories} value={row.category || null} placeholder="Choose a category"
                allowDeselect={false} onChange={category => update({ category: category ?? '' })} />
              <TextInput label="Label" value={row.label ?? ''} placeholder={row.filename}
                onChange={event => update({ label: event.currentTarget.value })} />
              <FileInput label={row.filename ? 'Replace artwork' : 'Artwork'} required={!row.filename} accept={accept} clearable
                placeholder={row.filename || 'Choose an image'} value={row.upload} onChange={upload => update({ upload })} />
            </Stack>
          </div>} />
      </div>
      <div className="model-editor-panel" data-editor-section="credits" tabIndex={-1} role="group" aria-label="Credits">
        <EditorRows title="Credits" addLabel="Add credit" items={credits} onChange={setCredits} blank={() => ({ role: '', name: '', url: '' })}
          fields={(row, update) => <div className="model-editor-credit-fields">
            <TextInput label="Role" required value={row.role} onChange={event => update({ role: event.currentTarget.value })} />
            <TextInput label="Name" required value={row.name} onChange={event => update({ name: event.currentTarget.value })} />
            <TextInput label="Link" type="url" value={row.url ?? ''} onChange={event => update({ url: event.currentTarget.value })} />
          </div>} />
      </div>
      <div className="model-editor-panel model-editor-history" data-editor-section="history" tabIndex={-1} role="group" aria-label="History">
        <HistoryFields title="Updates" items={updates} onChange={setUpdates} />
        <HistoryFields title="Model history" items={history} onChange={setHistory} />
      </div>
    </div>
    <div className="model-editor-footer">
      {error && <Alert color="red" role="alert">{error}</Alert>}
      <Group justify="flex-end">
        <Button variant="default" disabled={saving} onClick={close}>Cancel</Button>
        <Button type="submit" loading={saving} leftSection={<Save size={16} />}>{model ? 'Save changes' : 'Add model'}</Button>
      </Group>
    </div>
  </form>;
}

export function ModelEditorButton({ model }: { model?: Model }) {
  const [opened, setOpened] = useState(false);
  const label = model ? 'Edit model' : 'Add model';
  return <>
    <Button variant="light" leftSection={model ? <Pencil size={15} /> : <Plus size={16} />} onClick={() => setOpened(true)}>
      {label}
    </Button>
    <Modal opened={opened} onClose={() => setOpened(false)} title={
      <span className="model-editor-title">{label}{model && <small>{model.editor_revision ? model.name : model.dir_name || model.name}</small>}</span>
    } size={1040} classNames={{ content: 'model-editor-dialog', body: 'model-editor-body' }} closeOnClickOutside={false}>
      {opened && <ModelForm model={model} close={() => setOpened(false)} />}
    </Modal>
  </>;
}
