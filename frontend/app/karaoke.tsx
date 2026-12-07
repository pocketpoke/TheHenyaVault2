'use client';

import { Button, Group } from '@mantine/core';
import { ChevronLeft, Clapperboard, Download, Headphones, Music2, Play } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { Song } from './catalog';
import WatchPlayer from './watch-player';
import { ShareAction } from './watch-actions';
import { FavoriteButton } from './account-controls';

type Mode = 'video' | 'audio';

export function songHref(song: Song, mode: Mode) {
  return `/music/${encodeURIComponent(song.folder)}/${mode}`;
}

function SongActions({ song, active }: { song: Song; active?: Mode }) {
  return <div className="karaoke-actions">
    {song.video && <Button component={Link} prefetch={false} href={songHref(song, 'video')} variant={active === 'video' ? 'filled' : 'light'}
      aria-current={active === 'video' ? 'page' : undefined} leftSection={<Clapperboard size={16} />}>Watch</Button>}
    {song.audio && <Button component={Link} prefetch={false} href={songHref(song, 'audio')} variant={active === 'audio' ? 'filled' : 'default'}
      aria-current={active === 'audio' ? 'page' : undefined} leftSection={<Headphones size={16} />}>Listen</Button>}
  </div>;
}

export function KaraokeGallery({ songs, search }: { songs: Song[]; search: string }) {
  return <section aria-labelledby="karaoke-heading">
    <div className="section-heading"><h3 id="karaoke-heading">Karaoke</h3></div>
    {songs.length ? <div className="media-grid">{songs.map(song => <KaraokeCard key={song.folder} song={song} />)}</div>
      : <p className="empty">{search ? 'No karaoke songs match your search.' : 'No karaoke songs are available.'}</p>}
  </section>;
}

export function KaraokeCard({ song }: { song: Song }) {
  return <Link className="media-card karaoke-card" prefetch={false} href={songHref(song, song.video ? 'video' : 'audio')}>
      <div className="cover music-cover">
        {song.image ? <img src={song.image} alt="" loading="lazy" /> : <Music2 size={29} />}
        <span className="cover-play" aria-hidden="true"><Play size={18} fill="currentColor" /></span>
      </div>
      <h3>{song.title}</h3>
      {song.artist && <p>{song.artist}</p>}
  </Link>;
}

export function KaraokePlayer({ song, mode, initialTime, signedIn }: { song: Song; mode: Mode; initialTime: number; signedIn: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  const [theater, setTheater] = useState(false);
  const source = song[mode];
  useEffect(() => {
    const media = mode === 'video' ? video.current : audio.current;
    if (!media) return;
    function loadPlayback() {
      if (!Number.isFinite(media.duration) || media.duration <= 0) return;
      setDuration(media.duration);
      if (initialTime > 0) media.currentTime = Math.min(initialTime, media.duration);
    }
    if (media.readyState >= 1) loadPlayback();
    else media.addEventListener('loadedmetadata', loadPlayback, { once: true });
    return () => media.removeEventListener('loadedmetadata', loadPlayback);
  }, [mode, source, initialTime]);
  return <div className={theater ? 'watch-page watch-theater' : 'watch-page'}>
    <Link className="back" href="/music" prefetch={false}><ChevronLeft size={17} /> All music</Link>
    <div className="watch">
      <div>
        {source ? <div className={mode === 'audio' ? 'karaoke-audio' : undefined}>
          {mode === 'audio' && <div className="cover music-cover release-cover">
            {song.image ? <img src={song.image} alt="" /> : <Music2 size={36} />}
          </div>}
          <WatchPlayer video={video} filename={song.folder} audio={mode === 'audio'} theater={theater}
            onTheater={() => setTheater(value => !value)}>
            {mode === 'video' ? <video ref={video} slot="media" aria-label={`${song.title} video`} src={source}
              poster={song.image ?? undefined} playsInline autoPlay onError={() => setFailed(true)} />
              : <audio ref={audio} slot="media" aria-label={`${song.title} audio`} src={source} autoPlay
                onError={() => setFailed(true)} />}
          </WatchPlayer>
        </div> : <p className="empty">This playback option is unavailable.</p>}
        {failed && <p role="status">This recording couldn’t be played.</p>}
        <div className="watch-metadata">
          <h1 className="watch-title">{song.title}</h1>
          <Group justify="space-between" gap={10}>
            <p className="muted">{song.artist ? `Karaoke · Originally by ${song.artist}` : 'Karaoke · Henya the Genius'}</p>
            <Group gap={7}>
              {signedIn && <FavoriteButton kind="karaoke" id={song.folder} />}
              {source && <ShareAction href={songHref(song, mode)} title="Share song" duration={duration}
                getTime={() => (mode === 'video' ? video.current : audio.current)?.currentTime ?? 0} />}
            </Group>
          </Group>
        </div>
      </div>
      <aside className="watch-aside karaoke-download-panel" aria-label="Karaoke downloads">
        <h2>Downloads</h2>
        <div className="karaoke-downloads">
          {song.video && <Button component="a" variant="default" href={song.video + '&download=1'} download
            leftSection={<Download size={17} />}>Download video (MP4)</Button>}
          {song.audio && <Button component="a" variant="default" href={song.audio + '&download=1'} download
            leftSection={<Download size={17} />}>Download audio (M4A)</Button>}
          {!song.video && !song.audio && <p className="muted">No downloads are available.</p>}
        </div>
        <SongActions song={song} active={mode} />
      </aside>
    </div>
  </div>;
}
