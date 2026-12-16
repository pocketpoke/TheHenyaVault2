'use client';

import { ChristmasLights } from './christmas-lights';

import { Button } from '@mantine/core';
import { ArrowRight, ExternalLink, Grid2X2, Heart, Image as ImageIcon, Music2, Play, Repeat, Twitter, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { AccountOverviewData } from './accounts';
import type { LiveSchedule } from './archive-live-types';
import type { Model, Song, Stream } from './catalog';
import { releaseThumbnail, type MusicRelease } from './music-releases';
import { date, StreamCard, WatchProgressCard } from './stream-card';

const asset = (kind: string, path: string) => '/assets?' + new URLSearchParams({ kind, path });

function LiveReplayCard() {
  const [schedule, setSchedule] = useState<{ data: LiveSchedule; received: number }>();
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      let delay = 15_000;
      try {
        const response = await fetch('/api/live', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Live status unavailable');
        const data: LiveSchedule = await response.json();
        if (controller.signal.aborted) return;
        setSchedule({ data, received: performance.now() });
        if (data.current) delay = Math.max(150, Math.min(data.current.end - data.serverTime, 30_000));
      } catch {
        if (!controller.signal.aborted) setSchedule({ data: { current: null, next: null, serverTime: 0 }, received: 0 });
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, delay);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  const current = schedule?.data.current;
  return <section className="home-quick-card">
    <h2><Repeat size={18} aria-hidden="true" /> 24/7 Replay</h2>
    <Link href="/live" prefetch={false} className="home-live-link"
      onPointerEnter={event => {
        if (event.pointerType === 'mouse' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) setPreview(true);
      }} onPointerLeave={() => setPreview(false)}>
      <span className="home-live-art">
        {current?.thumbnail && <img src={current.thumbnail} alt="" />}
        {preview && current && <video key={current.start + current.video} src={current.video} muted autoPlay playsInline
          aria-hidden="true" onLoadedMetadata={event => {
            const player = event.currentTarget;
            const seconds = (schedule.data.serverTime - current.start + performance.now() - schedule.received) / 1000;
            player.currentTime = Math.max(0, Math.min(seconds, player.duration - 0.1));
          }} />}
        <span className="home-live-play"><Play size={18} fill="currentColor" aria-hidden="true" /></span>
      </span>
      <span className="home-live-caption">
        <span><strong>Watch replay</strong><small>{current?.title ?? (schedule ? 'No replay available' : 'Checking the schedule…')}</small></span>
        <ArrowRight size={17} aria-hidden="true" />
      </span>
    </Link>
  </section>;
}

function HomeQuickCards({ vods, models, songs }: { vods: number; models: number; songs: number }) {
  return <div className="home-quick-grid">
    <LiveReplayCard />
    <section className="home-quick-card">
      <h2>Archive at a glance</h2>
      <dl className="home-quick-stats">
        <div><dt>VODs archived</dt><dd>{vods.toLocaleString('en-US')}</dd></div>
        <div><dt>Models</dt><dd>{models.toLocaleString('en-US')}</dd></div>
        <div><dt>Songs &amp; covers</dt><dd>{songs.toLocaleString('en-US')}</dd></div>
      </dl>
      <Link href="/stats" prefetch={false} className="home-section-link">Archive statistics <ArrowRight size={16} aria-hidden="true" /></Link>
    </section>
    <section className="home-quick-card">
      <h2>Follow Henya</h2>
      <ul className="home-social-links">
        <li><a href="https://www.twitch.tv/henyathegenius" target="_blank" rel="noreferrer">
          <img src="/platforms/twitch.svg" alt="" /> Twitch <ExternalLink size={14} aria-hidden="true" />
        </a></li>
        <li><a href="https://www.youtube.com/@henyathegenius" target="_blank" rel="noreferrer">
          <img src="/platforms/youtube.svg" alt="" /> YouTube <ExternalLink size={14} aria-hidden="true" />
        </a></li>
        <li><a href="https://twitter.com/henyathegenius" target="_blank" rel="noreferrer">
          <Twitter size={17} aria-hidden="true" /> Twitter <ExternalLink size={14} aria-hidden="true" />
        </a></li>
      </ul>
    </section>
  </div>;
}

export function LatestVod({ stream }: { stream: Pick<Stream, 'number' | 'title' | 'thumbnail' | 'date'> }) {
  return <section className="hero" aria-label="Latest VOD">
    <img className="hero-art" src={stream.thumbnail ?? asset('branding', 'vods-hero-dark.png')} alt="" />
    <div className="hero-content">
      <span className="hero-kicker">Latest VOD</span>
      <h2>{stream.title}</h2>
      <p>{date(stream.date)} · Stream {stream.number}</p>
      <Button component={Link} prefetch={false} href={'/vods/' + stream.number} size="md"
        leftSection={<Play size={16} fill="currentColor" />}>Watch stream</Button>
    </div>
  </section>;
}

type ExploreSection = {
  href: string; title: string; detail: string; icon: LucideIcon;
  previews: { image: string; detail?: string }[];
};

function ExploreCard({ item, interval }: { item: ExploreSection; interval: number }) {
  const [index, setIndex] = useState(0);
  const count = item.previews.length;
  const current = count ? item.previews[index % count] : undefined;
  useEffect(() => {
    if (count < 2) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    function prepareNext() {
      if (document.hidden || motion.matches) {
        timer = setTimeout(prepareNext, interval);
        return;
      }
      const offset = 1 + Math.floor(Math.random() * (count - 1));
      const next = (index + offset) % count;
      const image = new Image();
      image.src = item.previews[next].image;
      const ready = image.decode().then(() => true, () => false);
      timer = setTimeout(async () => {
        const decoded = await ready;
        if (!active) return;
        if (decoded && !document.hidden && !motion.matches) setIndex(next);
        else prepareNext();
      }, interval);
    }
    prepareNext();
    return () => { active = false; clearTimeout(timer); };
  }, [count, index, interval, item.previews]);
  return <Link href={item.href} prefetch={false} className="home-explore-card">
    <div className="home-explore-art">
      {current ? <img src={current.image} alt="" /> : <item.icon size={30} aria-hidden="true" />}
    </div>
    <div className="home-explore-caption">
      <div><h3>{item.title}</h3><p>{current?.detail ?? item.detail}</p></div>
      <ArrowRight size={17} aria-hidden="true" />
    </div>
  </Link>;
}

export function VaultHome({ streams, models, songs, releases, streamCount = streams.length, picturePreviews = [], progress = [] }: {
  streams: Stream[]; models: Model[]; songs: Song[]; releases: MusicRelease[]; picturePreviews?: string[];
  streamCount?: number;
  progress?: AccountOverviewData['progress'];
}) {
  const resumable = progress.flatMap(entry => {
    const stream = streams.find(item => item.recordings.some(recording => recording.vodId === entry.vod_id));
    return stream ? [{ entry, stream }] : [];
  });
  const sections: ExploreSection[] = [
    { href: '/models', title: 'Models', detail: 'Model gallery', icon: Grid2X2,
      previews: models.filter(model => model.image).map(model => ({
        image: asset('models', model.dir_name + '/' + model.image), detail: model.editor_revision ? model.name : model.dir_name || model.name,
      })) },
    { href: '/music', title: 'Music', detail: 'Browse songs & covers', icon: Music2,
      previews: [
        ...releases.map(track => ({ image: releaseThumbnail(track.videoId), detail: track.title })),
        ...songs.flatMap(song => song.image ? [{ image: song.image, detail: song.title }] : []),
      ] },
    { href: '/pictures', title: 'Pictures', detail: 'Browse the gallery', icon: ImageIcon,
      previews: picturePreviews.map(image => ({ image })) },
    { href: '/headpat', title: 'Headpat', detail: 'Give Henya headpats and earn IQ',
      icon: Heart, previews: ['henya-pet-default.png', 'henya-petpet.gif'].map(name => ({ image: asset('branding', name) })) },
  ];
  return <div className="home-page">
    <section className="hero home-hero" aria-labelledby="home-title">
      <img className="hero-art" src={asset('branding', 'home-hero.png')} alt="" />
      <ChristmasLights count={18} />
      <div className="christmas-snowdrifts" aria-hidden="true" />
      <div className="new-year-fireworks" aria-hidden="true"><i /><i /><i /><i /><i /><i /></div>
      <div className="new-year-sparklers" aria-hidden="true"><i /><i /></div>
      <div className="hero-content">
        <span className="christmas-greeting">Merry Christmas, dayo!</span>
        <span className="new-year-greeting">Happy New Year, dayo!</span>
        <h1 id="home-title">The Henya Vault</h1>
        <p>Everything Henya, all of the time, forever dayo.</p>
      </div>
    </section>
    <HomeQuickCards vods={streamCount} models={models.length} songs={songs.length + releases.length} />
    {resumable.length > 0 && <section className="catalog-section" aria-labelledby="home-continue-title">
      <div className="catalog-section-heading">
        <h2 id="home-continue-title">Continue watching</h2>
        <Link href="/account" prefetch={false} className="home-section-link">View all <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      <div className="media-grid">{resumable.map(({ entry, stream }) =>
        <WatchProgressCard key={entry.vod_id} stream={stream} entry={entry} />)}</div>
    </section>}
    {streams.length > 0 && <section className="catalog-section" aria-labelledby="home-recent-title">
      <div className="catalog-section-heading">
        <h2 id="home-recent-title">Recent streams</h2>
        <Link href="/vods" prefetch={false} className="home-section-link">View all <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      <div className="media-grid">{streams.slice(0, 4).map(stream => <StreamCard key={stream.number} stream={stream} />)}</div>
    </section>}
    <section className="catalog-section" aria-labelledby="home-explore-title">
      <div className="catalog-section-heading"><h2 id="home-explore-title">Explore the Vault</h2></div>
      <div className="home-explore-grid">{sections.map((item, index) =>
        <ExploreCard item={item} key={item.href} interval={8_000 + index * 2_000} />)}</div>
    </section>
  </div>;
}
