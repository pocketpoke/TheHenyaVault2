'use client';

import { ChristmasLights } from './christmas-lights';

import { Badge, Button, Group, SegmentedControl, Select, Tabs } from '@mantine/core';
import { FavoriteButton } from './account-controls';
import { ModelEditorButton } from './model-editor';
import { ShareAction } from './watch-actions';
import { ChevronLeft, ExternalLink, Play, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useLocalStorage } from '@mantine/hooks';
import type { CSSProperties } from 'react';
import type { Model, Stream } from './catalog';

function modelAsset(file: string) {
  return '/assets?' + new URLSearchParams({ kind: 'models', path: file });
}

function releasedOn(model: Model) {
  return Date.parse(model.released.replace(/(\d)(st|nd|rd|th)\b/g, '$1')) || 0;
}

function modelName(model: Model) {
  return model.editor_revision ? model.name : model.dir_name || model.name;
}

function galleryGlowStyle(slug: string): CSSProperties {
  // Seed the timing from the model so filtering keeps its individual rhythm.
  let seed = 2166136261;
  for (const character of slug) {
    seed = Math.imul(seed ^ character.charCodeAt(0), 16777619);
  }
  const duration = 52 + ((seed >>> 0) % 21);
  const phase = (seed >>> 8) / 0x1000000;
  return {
    '--glow-duration': `${duration}s`,
    '--glow-delay': `${-phase * duration}s`,
    '--glow-direction': seed & 1 ? 'reverse' : 'normal',
  } as CSSProperties;
}

function toggleName(toggle: Model['toggles'][number]) {
  if (toggle.label) return toggle.label;
  const stem = toggle.filename.replace(/\.[^.]+$/, '');
  const prefix = toggle.category + ' ';
  return stem.toLowerCase().startsWith(prefix.toLowerCase()) ? stem.slice(prefix.length) : stem;
}

function creditUrl(url: string | null) {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

export function ModelGallery({ models, search, canEdit }: { models: Model[]; search: string; canEdit?: boolean }) {
  const [savedFormat, setFormat] = useLocalStorage({ key: 'vault-model-format', defaultValue: 'All' });
  const [sort, setSort] = useLocalStorage({ key: 'vault-model-sort', defaultValue: 'newest' });
  const ordered = models.toSorted((a, b) => releasedOn(b) - releasedOn(a));
  const featured = ordered.find(model => model.image);
  const formats = ['All', ...new Set(ordered.map(model => model.type).filter(Boolean))];
  const format = formats.includes(savedFormat) ? savedFormat : 'All';
  const matches = ordered.filter(model => (format === 'All' || model.type === format) &&
    (!search || [model.name, model.dir_name, model.type, model.released]
      .some(value => value.toLowerCase().includes(search))));
  matches.sort((a, b) => {
    const nameOrder = modelName(a).localeCompare(modelName(b), 'en', { numeric: true, sensitivity: 'base' });
    if (sort === 'name-asc') return nameOrder;
    if (sort === 'name-desc') return -nameOrder;
    const first = releasedOn(a);
    const second = releasedOn(b);
    return Number(Boolean(second)) - Number(Boolean(first))
      || (sort === 'oldest' ? first - second : second - first)
      || nameOrder;
  });

  return <div className="models-page">
    <div className="catalog-page-heading"><h1>Models</h1>{canEdit && <ModelEditorButton />}</div>
    {featured && !search && <section className="models-feature" aria-label="Latest model">
      <ChristmasLights count={20} />
      <div className="models-feature-copy">
        <p className="models-feature-kicker">Latest model</p>
        <h2>{modelName(featured)}</h2>
        <p className="models-feature-meta">{featured.type} <span>·</span> {featured.released}</p>
        <Button component={Link} prefetch={false} href={'/models/' + featured.slug} size="md">Explore model</Button>
      </div>
      <div className="models-feature-art">
        <img src={modelAsset(featured.dir_name + '/' + featured.image)} alt={modelName(featured)} />
      </div>
    </section>}
    <section className="catalog-section" aria-label="Model gallery">
      <div className="catalog-section-heading">
        <div><h2>{search ? 'Search results' : 'Model gallery'}</h2>
          <p>{matches.length} {matches.length === 1 ? 'model' : 'models'}</p></div>
        <Group gap={8} justify="flex-end">
          <SegmentedControl value={format} onChange={setFormat} data={formats} aria-label="Model format" />
          <Select aria-label="Sort models" value={sort} onChange={value => { if (value) setSort(value); }} allowDeselect={false} w={190}
            data={[
              { value: 'newest', label: 'Release date: newest' },
              { value: 'oldest', label: 'Release date: oldest' },
              { value: 'name-asc', label: 'Name: A–Z' },
              { value: 'name-desc', label: 'Name: Z–A' },
            ]} />
        </Group>
      </div>
      {matches.length ? <div className="models-grid">
        {matches.map(model => <ModelCard model={model} key={model.slug} />)}
      </div> : <p className="empty">No models match your search and filters.</p>}
    </section>
  </div>;
}

export function ModelCard({ model }: { model: Model }) {
  return <Link className="models-card" href={'/models/' + model.slug} prefetch={false}>
    <div className="models-card-art" style={galleryGlowStyle(model.slug)}>
      {model.image && <img src={modelAsset(model.dir_name + '/' + model.image)} alt="" loading="lazy" />}
    </div>
    <div className="models-card-caption">
      <div><h3>{modelName(model)}</h3><p>{model.released}</p></div>
      {model.type && <Badge variant="light" size="sm" className="models-format">{model.type}</Badge>}
    </div>
  </Link>;
}

export function ModelDetail({ model, streams, signedIn, canEdit }: { model: Model; streams: Stream[]; signedIn: boolean; canEdit?: boolean }) {
  const baseImage = model.image ? model.dir_name + '/' + model.image : '';
  const [selectedToggle, setSelectedToggle] = useState<Model['toggles'][number] | null>(null);
  const toggles = model.toggles.filter(toggle => toggle.imagePath);
  const groups = [...new Set(toggles.map(toggle => toggle.category))];
  const [category, setCategory] = useState(groups[0] ?? '');
  const image = selectedToggle?.imagePath || baseImage;
  const debut = model.debut_vod?.split('-')[0];
  const canOpenDebut = streams.some(item => String(item.number) === debut);
  const history = [...model.updates, ...model.history];
  const name = modelName(model);

  return <div className="models-page">
    <Link href="/models" className="back" prefetch={false}><ChevronLeft size={17} /> All models</Link>
    <div className="model-showcase">
      <figure className="model-showcase-stage">
        <ChristmasLights count={12} />
        {image && <img src={modelAsset(image)} alt={name + (selectedToggle ? ' · ' + toggleName(selectedToggle) : '')} />}
        <figcaption>{selectedToggle ? toggleName(selectedToggle) : 'Default model'}</figcaption>
      </figure>
      <div className="model-showcase-details">
        <header className="model-showcase-heading">
          {model.type && <Badge variant="light" className="models-format">{model.type}</Badge>}
          <h1>{name}</h1>
          {model.released && <p>Debuted {model.released}</p>}
          <Group mt="md" gap={8}>
            {canEdit && <ModelEditorButton model={model} />}
            {canOpenDebut && <Button component={Link} prefetch={false} href={'/vods/' + debut} variant="light" leftSection={<Play size={15} />}>Watch debut</Button>}
            {signedIn && <FavoriteButton kind="model" id={model.slug} />}
            <ShareAction href={'/models/' + encodeURIComponent(model.slug)} title="Share model" variant="light" />
          </Group>
        </header>
        <Tabs defaultValue={toggles.length ? 'showcase' : 'details'} className="model-showcase-tabs">
          <Tabs.List>
            {toggles.length > 0 && <Tabs.Tab value="showcase">Showcase</Tabs.Tab>}
            <Tabs.Tab value="details">Credits &amp; history</Tabs.Tab>
          </Tabs.List>
          {toggles.length > 0 && <Tabs.Panel value="showcase" className="model-tab-panel">
            <div className="model-toggle-toolbar">
              <div className="model-toggle-categories" role="group" aria-label="Toggle category">
                {groups.map(group => <Button key={group} size="compact-sm" radius="xl"
                  variant={group === category ? 'filled' : 'default'} aria-pressed={group === category}
                  onClick={() => setCategory(group)}>{group}</Button>)}
              </div>
              {baseImage && <Button size="compact-sm" variant="subtle" onClick={() => setSelectedToggle(null)}
                disabled={!selectedToggle} leftSection={<RotateCcw size={14} />}>Reset</Button>}
            </div>
            <div className="model-toggle-grid">
              {toggles.filter(toggle => toggle.category === category).map((toggle, index) =>
                <button type="button" key={toggle.imagePath + ':' + index} aria-pressed={image === toggle.imagePath}
                  onClick={() => setSelectedToggle(toggle)}>
                  <span className="model-toggle-image"><img src={modelAsset(toggle.imagePath!)} alt="" loading="lazy" /></span>
                  <span>{toggleName(toggle)}</span>
                </button>)}
            </div>
          </Tabs.Panel>}
          <Tabs.Panel value="details" className="model-tab-panel">
            {model.credits.length > 0 && <>
              <h2>Credits</h2>
              <dl className="model-credits">{model.credits.map((credit, index) => {
                const url = creditUrl(credit.url);
                return <div key={index}><dt>{credit.role}</dt><dd>{url
                  ? <a href={url} target="_blank" rel="noreferrer">{credit.name} <ExternalLink size={13} /></a>
                  : credit.name}</dd></div>;
              })}</dl>
            </>}
            {history.length > 0 && <>
              <h2>Model history</h2>
              <ul className="model-history">{history.map((update, index) =>
                <li key={index}>
                  <span>{update.date}</span>
                  <ul className="model-history-changes">
                    {update.description.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map((change, changeIndex) =>
                      <li key={changeIndex}>{change}</li>)}
                  </ul>
                </li>)}</ul>
            </>}
            {!history.length && !model.credits.length && <p className="muted">No credits or history are listed for this model.</p>}
          </Tabs.Panel>
        </Tabs>
      </div>
    </div>
  </div>;
}
