'use client';

import { Button } from '@mantine/core';
import { Heart } from 'lucide-react';
import { useEffect, useState, type RefObject } from 'react';
import type { FavoriteKind } from './accounts';

export function FavoriteButton({ kind, id }: { kind: FavoriteKind; id: string }) {
  const [favorite, setFavorite] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/account/favorite?' + new URLSearchParams({ kind, id }), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Favorite unavailable');
        setFavorite((await response.json()).favorite);
      }).catch(() => {
        if (!controller.signal.aborted) setError('Couldn’t load favorite.');
      });
    return () => controller.abort();
  }, [kind, id]);

  async function toggleFavorite() {
    if (favorite === null || pending) return;
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/account/favorite', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, id, favorite: !favorite }) });
      if (!response.ok) throw new Error('Favorite unavailable');
      setFavorite((await response.json()).favorite);
    } catch {
      setError('Couldn’t save favorite. Try again.');
    } finally {
      setPending(false);
    }
  }

  const compact = kind === 'vod' || kind === 'karaoke';
  return <div className="favorite-control">
    <Button type="button" size={compact ? 'compact-sm' : undefined} radius={compact ? 'xl' : undefined}
      variant={kind === 'model' || favorite ? 'light' : 'default'}
      loading={pending} disabled={favorite === null} aria-pressed={favorite === true}
      leftSection={<Heart size={15} fill={favorite ? 'currentColor' : 'none'} />} onClick={toggleFavorite}>
      {favorite ? 'Favorited' : 'Favorite'}
    </Button>
    {error && <small role="status">{error}</small>}
  </div>;
}

export function useWatchActivity(player: RefObject<HTMLVideoElement | null>, recording?: string, sample = false) {
  useEffect(() => {
    const video = player.current;
    if (!video || !recording) return;
    let played = false;
    let historySaved = false;
    let lastPosition = -1;
    let lastSent = 0;
    function save(force = false) {
      if (!played || video.readyState < 1 || !Number.isFinite(video.currentTime)) return;
      const capturedAt = Date.now();
      const position = Math.floor(video.currentTime);
      if ((!force && capturedAt - lastSent < 5000) || position === lastPosition) return;
      lastPosition = position;
      lastSent = capturedAt;
      void fetch('/api/account/watch', { method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recording, position, capturedAt, started: !historySaved, sample }) })
        .then(response => { if (response.ok) historySaved = true; else if (lastSent === capturedAt) lastPosition = -1; })
        .catch(() => { if (lastSent === capturedAt) lastPosition = -1; });
    }
    const playing = () => { played = true; save(true); };
    const periodic = () => save();
    const flush = () => save(true);
    video.addEventListener('playing', playing);
    video.addEventListener('timeupdate', periodic);
    for (const event of ['pause', 'seeked', 'ended']) video.addEventListener(event, flush);
    window.addEventListener('pagehide', flush);
    if (!video.paused) playing();
    return () => {
      flush();
      video.removeEventListener('playing', playing);
      video.removeEventListener('timeupdate', periodic);
      for (const event of ['pause', 'seeked', 'ended']) video.removeEventListener(event, flush);
      window.removeEventListener('pagehide', flush);
    };
  }, [player, recording, sample]);
}
