'use client';

import { Select } from '@mantine/core';
import { CalendarDays, Clapperboard, Clock3, Film } from 'lucide-react';
import Link from 'next/link';
import { useLocalStorage } from '@mantine/hooks';
import type { Stream } from './catalog';
import { date } from './stream-card';
import { getStreamFeatures, streamFeatureLabels } from './stream-summary';

const number = new Intl.NumberFormat('en-US');
const month = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
const months = Array.from({ length: 12 }, (_, index) => month.format(new Date(Date.UTC(2000, index, 1))));

function BarList({ rows, max }: { rows: { label: string; value: number; href?: string }[]; max?: number }) {
  const scale = Math.max(1, max ?? Math.max(...rows.map(row => row.value)));
  return <ul className="archive-stat-bars">
    {rows.map(row => <li key={row.label}>
      {row.href ? <Link href={row.href} prefetch={false}>{row.label}</Link> : <span>{row.label}</span>}
      <strong>{number.format(row.value)}</strong>
      <div className="archive-stat-track" aria-hidden="true"><div style={{ width: `${100 * row.value / scale}%` }} /></div>
    </li>)}
  </ul>;
}

export function ArchiveStats({ streams }: { streams: Stream[] }) {
  const [savedYear, setYear] = useLocalStorage({ key: 'vault-stats-year', defaultValue: 'all' });
  const years = [...new Set(streams.map(stream => stream.date.slice(0, 4)))].sort();
  const year = years.includes(savedYear) ? savedYear : 'all';
  const allYears = year === 'all';
  const selection = allYears ? streams : streams.filter(stream => stream.date.startsWith(year + '-'));
  const timeline = (allYears ? years : months).map(label => ({ label, value: 0 }));
  const categories = new Map<string, number>();
  const coverage = { twitchChat: 0, tags: 0, youtube: 0, youtubeChat: 0 };
  const platforms = { 'Twitch only': 0, 'YouTube only': 0, 'Twitch and YouTube': 0 };
  let recordings = 0, seconds = 0, multipart = 0, peak: Stream | undefined;
  for (const stream of selection) {
    const bucket = (allYears ? years.indexOf(stream.date.slice(0, 4)) : Number(stream.date.slice(5, 7)) - 1);
    if (timeline[bucket]) timeline[bucket].value++;
    for (const name of new Set(stream.categories)) categories.set(name, (categories.get(name) ?? 0) + 1);
    const features = getStreamFeatures(stream);
    for (const key of Object.keys(coverage) as (keyof typeof coverage)[]) if (features[key]) coverage[key]++;
    const twitch = stream.recordings.some(record => record.platform === 'Twitch');
    if (twitch) platforms[features.youtube ? 'Twitch and YouTube' : 'Twitch only']++;
    else if (features.youtube) platforms['YouTube only']++;
    recordings += stream.recordings.length;
    if (new Set(stream.recordings.flatMap(record => record.part === null ? [] : [record.part])).size > 1) multipart++;
    if (stream.durationSeconds > 0) {
      seconds += stream.durationSeconds;
      if (!peak || stream.durationSeconds > peak.durationSeconds) peak = stream;
    }
  }
  const leadingCategories = [...categories].sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
    .slice(0, 8).map(([name, value]) => ({ label: name, value, href: '/vods?' + new URLSearchParams({ category: name }) }));
  const cards = [
    { label: 'Archived streams', value: selection.length, icon: Clapperboard },
    { label: 'Recordings', value: recordings, icon: Film },
    { label: 'Hours', value: Math.round(seconds / 3600), icon: Clock3 },
    { label: 'Multipart streams', value: multipart, icon: CalendarDays },
  ];
  return <div className="archive-stats">
    <div className="catalog-page-heading archive-stats-heading">
      <h1>Archive statistics</h1>
      {years.length > 0 && <Select aria-label="Archive year" value={year} allowDeselect={false}
        onChange={value => { if (value) setYear(value); }}
        data={[{ value: 'all', label: 'All years' }, ...years.toReversed()]} />}
    </div>
    {!selection.length ? <p className="empty">No archived streams are available.</p> : <>
      <dl className="archive-stat-cards">{cards.map(card => <div key={card.label}>
        <dt><card.icon size={17} aria-hidden="true" />{card.label}</dt>
        <dd>{number.format(card.value)}</dd>
      </div>)}</dl>
      <div className="archive-stat-grid">
        <section><h2>{allYears ? 'Streams by year' : 'Streams by month'}</h2><BarList rows={timeline} /></section>
        <section><h2>Most streamed categories</h2>
          {leadingCategories.length ? <BarList rows={leadingCategories} /> : <p className="muted">No categories are listed.</p>}
        </section>
        <section><h2>Platform availability</h2>
          <BarList max={selection.length} rows={Object.entries(platforms).map(([label, value]) => ({ label, value }))} />
        </section>
        <section><h2>Chat and community tags</h2>
          <BarList max={selection.length} rows={Object.entries(streamFeatureLabels).filter(([key]) => key !== 'youtube')
            .map(([key, label]) => ({ label, value: coverage[key] }))} />
        </section>
      </div>
      {peak && <section className="archive-stats-highlight">
        <h2>Longest stream with a known duration</h2>
        <Link href={'/vods/' + peak.number} prefetch={false}>{peak.title}</Link>
        <p className="muted">{Math.floor(peak.durationSeconds / 3600)}h {Math.floor(peak.durationSeconds / 60) % 60}m · {date(peak.date)} · Stream {peak.number}</p>
      </section>}
    </>}
  </div>;
}
