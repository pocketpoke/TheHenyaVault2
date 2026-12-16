'use client';

import { Badge, Button } from '@mantine/core';
import { ArrowRight, Repeat } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import type { LiveChat, LiveSchedule } from './archive-live-types';
import { offsetChat } from './chat-timing';
import { ReplayMessage, type ChatMessage } from './replay-message';
import WatchPlayer from './watch-player';

function LiveReplayChat({ chat, seconds }: { chat: LiveChat; seconds: number }) {
  const [messages, setMessages] = useState<ChatMessage[]>();
  const [failed, setFailed] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const adjusted = useMemo(() => offsetChat(messages, chat.offset, chat.excerptStart), [messages, chat.offset, chat.excerptStart]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(chat.url, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Chat unavailable');
        return response.json();
      })
      .then(data => { if (!controller.signal.aborted) setMessages(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [chat.url]);

  let low = 0;
  let end = adjusted.length;
  while (low < end) {
    const middle = Math.floor((low + end) / 2);
    if (adjusted[middle].seconds <= seconds) low = middle + 1;
    else end = middle;
  }
  const start = Math.max(0, end - 80);
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [adjusted, end]);

  return <aside className="watch-aside live-chat" aria-label="Chat replay">
    <h2>Chat replay</h2>
    <div className="timeline" ref={list} tabIndex={0} aria-label="Replay messages">
      {end ? adjusted.slice(start, end).map((message, index) => <ReplayMessage key={start + index} message={message} />)
        : <p className="muted">{failed ? 'Chat replay could not be loaded.' : !messages ? 'Loading chat replay…'
          : !adjusted.length ? 'No chat messages are available.' : 'Chat appears here as the video plays.'}</p>}
    </div>
  </aside>;
}

export function LivePage() {
  const [schedule, setSchedule] = useState<LiveSchedule>();
  const [failed, setFailed] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const sound = useRef({ muted: false, volume: 1 });
  const sync = useRef({ time: 0, received: 0 });
  const current = schedule?.current;
  const playbackKey = current ? current.start + ':' + current.video : '';
  const [clock, setClock] = useState({ key: '', seconds: 0 });

  function align(player: HTMLVideoElement, start: number) {
    if (player.readyState < 1) return;
    const target = Math.max(0, (sync.current.time - start + performance.now() - sync.current.received) / 1000);
    const clamped = Math.min(target, Math.max(0, player.duration - 0.2));
    if (Number.isFinite(clamped) && Math.abs(player.currentTime - clamped) > 1) player.currentTime = clamped;
  }

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let slot: number | undefined;
    let pending = false;
    const controller = new AbortController();
    async function refresh() {
      if (pending) return;
      pending = true;
      clearTimeout(timer);
      let delay = 15_000;
      try {
        const response = await fetch('/api/live', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Live schedule unavailable');
        const data: LiveSchedule = await response.json();
        if (controller.signal.aborted) return;
        sync.current = { time: data.serverTime, received: performance.now() };
        if (slot !== data.current?.start) setVideoError(false);
        else if (data.current && video.current && !video.current.paused) align(video.current, data.current.start);
        slot = data.current?.start;
        setSchedule(data);
        setFailed(false);
        if (data.current) delay = Math.max(100, Math.min(delay, data.current.end - data.serverTime));
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        pending = false;
        if (!controller.signal.aborted) timer = setTimeout(refresh, delay);
      }
    }
    function whenVisible() { if (!document.hidden) void refresh(); }
    void refresh();
    document.addEventListener('visibilitychange', whenVisible);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', whenVisible);
    };
  }, []);

  function join(event: SyntheticEvent<HTMLVideoElement>) {
    if (current) align(event.currentTarget, current.start);
  }

  return <div className={current?.chat ? 'live-page live-page-with-chat' : 'live-page'}>
    <div className="catalog-page-heading">
      <h1>24/7 Replay</h1>
      <p className="muted">Archived Henya VODs on a continuous rotation.</p>
    </div>
    {current ? <>
      <div className={current.chat ? 'live-playback watch' : 'live-playback'}>
        <WatchPlayer video={video} filename={'henya-live-' + current.streamNumber} live>
          <video key={playbackKey} ref={video} slot="media" src={current.video}
            poster={current.thumbnail ?? undefined} autoPlay muted={sound.current.muted} playsInline
            aria-label="Archived replay video"
            onLoadedMetadata={event => { event.currentTarget.volume = sound.current.volume; join(event); }}
            onPlay={join} onError={() => setVideoError(true)}
            onTimeUpdate={current.chat ? event => setClock({ key: playbackKey, seconds: event.currentTarget.currentTime }) : undefined}
            onVolumeChange={event => { sound.current = { muted: event.currentTarget.muted, volume: event.currentTarget.volume }; }} />
        </WatchPlayer>
        {current.chat && <LiveReplayChat key={playbackKey + current.chat.url} chat={current.chat}
          seconds={clock.key === playbackKey ? clock.seconds : -1} />}
      </div>
      {failed && <p className="muted" role="status">Reconnecting to the replay schedule…</p>}
      {videoError && <p className="muted" role="status">This recording couldn’t play. The rotation will continue at the next slot.</p>}
      <div className="live-program">
        <Badge variant="light" leftSection={<Repeat size={13} aria-hidden="true" />}>Now replaying</Badge>
        <h2>{current.title}</h2>
        <Link href={current.href} prefetch={false} className="home-section-link">Open VOD <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      {schedule.next && <section className="live-next" aria-label="Up next">
        <h3>Up next</h3>
        <Link href={schedule.next.href} prefetch={false}>{schedule.next.title}</Link>
      </section>}
    </> : <div className="live-empty" role="status">
      <Repeat size={28} aria-hidden="true" />
      <p>{failed ? 'The replay schedule is unavailable. Retrying…' : schedule ? 'No playable recordings are available.' : 'Loading the replay schedule…'}</p>
      {schedule && !failed && <Button component={Link} href="/vods" prefetch={false} variant="light">Browse VODs</Button>}
    </div>}
  </div>;
}
