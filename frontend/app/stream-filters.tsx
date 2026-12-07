'use client';

import { Button, Checkbox, Modal, NumberInput, TextInput } from '@mantine/core';
import { SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import type { Stream } from './catalog';

export const streamFeatureLabels = {
  twitchChat: 'Twitch chat',
  tags: 'Community tags',
  youtube: 'YouTube version',
  youtubeChat: 'YouTube chat',
} as const;

type Feature = keyof typeof streamFeatureLabels;
export type Filters = {
  after: string;
  before: string;
  overMinutes: number | '';
  underMinutes: number | '';
  features: Feature[];
};

export const emptyFilters: Filters = { after: '', before: '', overMinutes: '', underMinutes: '', features: [] };

export function matchesFilters(stream: Stream, filters: Filters) {
  if (filters.after && stream.date <= filters.after) return false;
  if (filters.before && stream.date >= filters.before) return false;
  const length = stream.durationSeconds;
  if (filters.overMinutes !== '' && (length === null || length <= filters.overMinutes * 60)) return false;
  if (filters.underMinutes !== '' && (length === null || length >= filters.underMinutes * 60)) return false;

  const included = getStreamFeatures(stream);
  return filters.features.every(feature => included[feature]);
}

export function getStreamFeatures(stream: Stream): Record<Feature, boolean> {
  return {
    twitchChat: stream.recordings.some(item => item.platform === 'Twitch' && item.chat),
    tags: stream.recordings.some(item => item.hasTags),
    youtube: stream.recordings.some(item => item.platform === 'YouTube'),
    youtubeChat: stream.recordings.some(item => item.platform === 'YouTube' && item.chat),
  };
}

export default function StreamFilters({ value, onChange }: { value: Filters; onChange: (value: Filters) => void }) {
  const [opened, setOpened] = useState(false);
  const [draft, setDraft] = useState(value);
  const count = Number(Boolean(value.after)) + Number(Boolean(value.before)) +
    Number(value.overMinutes !== '') + Number(value.underMinutes !== '') + value.features.length;
  const dateError = draft.after && draft.before && draft.after >= draft.before;
  const lengthError = draft.overMinutes !== '' && draft.underMinutes !== '' && draft.overMinutes >= draft.underMinutes;

  function change<K extends keyof Filters>(key: K, value: Filters[K]) {
    setDraft(current => ({ ...current, [key]: value }));
  }

  return <>
    <Button variant={count ? 'light' : 'default'} size="compact-sm" className="stream-filter-button"
      leftSection={<SlidersHorizontal size={15} />} aria-haspopup="dialog" aria-expanded={opened}
      onClick={() => { setDraft(value); setOpened(true); }}>
      Filters{count ? ' (' + count + ')' : ''}
    </Button>
    <Modal title="Filter streams" opened={opened} centered size="lg" onClose={() => setOpened(false)}>
      <form className="stream-filter-form" onSubmit={event => {
        event.preventDefault();
        if (dateError || lengthError) return;
        onChange(draft);
        setOpened(false);
      }}>
        <fieldset>
          <legend>Stream date</legend>
          <div className="stream-filter-fields">
            <TextInput type="date" label="After" value={draft.after}
              onInput={event => change('after', event.currentTarget.value)} />
            <TextInput type="date" label="Before" value={draft.before}
              onInput={event => change('before', event.currentTarget.value)}
              error={dateError ? 'Before must be later than After.' : undefined} />
          </div>
        </fieldset>
        <fieldset>
          <legend>Duration</legend>
          <div className="stream-filter-fields">
            <NumberInput label="Over (minutes)" value={draft.overMinutes} min={0} allowNegative={false} allowDecimal={false}
              onChange={value => change('overMinutes', value === '' || !Number.isFinite(Number(value)) ? '' : Number(value))} />
            <NumberInput label="Under (minutes)" value={draft.underMinutes} min={0} allowNegative={false} allowDecimal={false}
              onChange={value => change('underMinutes', value === '' || !Number.isFinite(Number(value)) ? '' : Number(value))}
              error={lengthError ? 'Under must be greater than Over.' : undefined} />
          </div>
        </fieldset>
        <fieldset>
          <legend>Includes</legend>
          <div className="stream-filter-fields">
            {(Object.keys(streamFeatureLabels) as Feature[]).map(feature => <Checkbox key={feature} label={streamFeatureLabels[feature]}
              checked={draft.features.includes(feature)} onChange={event => {
                change('features', event.currentTarget.checked
                  ? [...draft.features, feature]
                  : draft.features.filter(item => item !== feature));
              }} />)}
          </div>
        </fieldset>
        <div className="category-actions">
          <Button variant="subtle" onClick={() => setDraft(emptyFilters)}>Clear filters</Button>
          <Button type="submit" disabled={Boolean(dateError || lengthError)}>Apply filters</Button>
        </div>
      </form>
    </Modal>
  </>;
}
