'use client';

import { ArrowUpRight, Pause, Play, X } from 'lucide-react';
import Link from 'next/link';
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './playback-dock.css';

type Playback = { href: string; title: string; content: ReactNode };
type ActivePlayback = Playback & { mini: boolean };
type Dock = {
  attach: (slot: HTMLDivElement, playback: Playback) => void;
  detach: (slot: HTMLDivElement) => void;
  advance: (ended: HTMLMediaElement, next: Playback) => void;
};
const PlaybackDock = createContext<Dock | null>(null);
export const usePlaybackDock = () => useContext(PlaybackDock);
const MinimizedPlayback = createContext(false);
export const useMinimizedPlayback = () => useContext(MinimizedPlayback);

function move(container: HTMLElement, target: HTMLElement & { moveBefore?: (node: Node, anchor: Node | null) => void }) {
  if (container.parentElement === target) return;
  // Moving a connected node atomically keeps its media and focus state intact.
  if (target.moveBefore && container.isConnected && target.isConnected) target.moveBefore(container, null);
  else target.appendChild(container);
}

function activeMedia(container: HTMLElement | null) {
  return container?.querySelector<HTMLMediaElement>('.watch-page video, .watch-page audio, .live-page video');
}

export function PlaybackDockProvider({ children }: { children: ReactNode }) {
  const [playback, setPlayback] = useState<ActivePlayback | null>(null);
  const [paused, setPaused] = useState(true);
  const active = useRef<ActivePlayback | null>(null);
  const container = useRef<HTMLDivElement | null>(null);
  const inline = useRef<HTMLDivElement | null>(null);
  const floating = useRef<HTMLDivElement | null>(null);

  function update(next: ActivePlayback | null) {
    active.current = next;
    setPlayback(next);
  }

  const dock = useMemo<Dock>(() => ({
    attach(slot, next) {
      if (!container.current) container.current = document.createElement('div');
      if (active.current?.href !== next.href) activeMedia(container.current)?.pause();
      inline.current = slot;
      move(container.current, slot);
      update({ ...next, mini: false });
    },
    detach(slot) {
      if (inline.current !== slot) return;
      inline.current = null;
      const current = active.current;
      const media = activeMedia(container.current);
      if (current && media && !media.paused && !media.ended && !media.error && floating.current) {
        if (container.current.contains(document.fullscreenElement)) void document.exitFullscreen().catch(() => {});
        move(container.current, floating.current);
        setPaused(media.paused);
        update({ ...current, mini: true });
      } else {
        update(null);
      }
    },
    advance(ended, next) {
      if (active.current?.mini && activeMedia(container.current) === ended && ended.ended) {
        update({ ...next, mini: true });
      }
    },
  }), []);

  useLayoutEffect(() => {
    const host = container.current;
    if (!host || !playback?.mini) return;
    const sync = () => {
      const media = activeMedia(host);
      setPaused(!media || media.paused || media.ended);
    };
    for (const event of ['play', 'pause', 'ended', 'error', 'emptied']) host.addEventListener(event, sync, true);
    sync();
    return () => {
      for (const event of ['play', 'pause', 'ended', 'error', 'emptied']) host.removeEventListener(event, sync, true);
    };
  }, [playback?.href, playback?.mini]);

  function toggle() {
    const media = activeMedia(container.current);
    if (!media) return;
    if (media.paused || media.ended) void media.play().catch(() => {});
    else media.pause();
  }

  function close() {
    activeMedia(container.current)?.pause();
    update(null);
  }

  return <PlaybackDock.Provider value={dock}>
    {children}
    <aside className="playback-mini" aria-label="Mini player" hidden={!playback?.mini}>
      <div className="playback-mini-media" ref={floating} />
      {playback?.mini && <div className="playback-mini-controls">
        <button type="button" aria-label={paused ? 'Play media' : 'Pause media'} onClick={toggle}>
          {paused ? <Play size={18} /> : <Pause size={18} />}
        </button>
        <Link className="playback-mini-title" href={playback.href} prefetch={false} title={playback.title}>
          {playback.title}
        </Link>
        <Link className="playback-mini-action" href={playback.href} prefetch={false} aria-label="Return to full player" title="Return to full player">
          <ArrowUpRight size={18} />
        </Link>
        <button type="button" aria-label="Close mini player" title="Close mini player" onClick={close}><X size={18} /></button>
      </div>}
    </aside>
    {playback && container.current && createPortal(
      <MinimizedPlayback.Provider value={playback.mini}>{playback.content}</MinimizedPlayback.Provider>,
      container.current, playback.href,
    )}
  </PlaybackDock.Provider>;
}

export function PlaybackSlot({ href, title, children }: { href: string; title: string; children: ReactNode }) {
  const dock = useContext(PlaybackDock);
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (slot.current) dock?.attach(slot.current, { href, title, content: children });
  }, [dock, href, title, children]);
  useLayoutEffect(() => {
    const target = slot.current;
    return () => { if (target) dock?.detach(target); };
  }, [dock]);
  return <div className="playback-inline" ref={slot} />;
}
