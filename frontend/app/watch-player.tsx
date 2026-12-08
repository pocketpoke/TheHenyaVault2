'use client';

import { FocusTrap } from '@mantine/core';
import CommunityTagText from './community-tag-text';
import type { DiscordEmojiIds } from './discord-emojis';
import { Camera, ChevronRight, Maximize, Minimize, PanelsTopLeft, RectangleHorizontal, X } from 'lucide-react';
import {
  MediaController, MediaControlBar, MediaMuteButton,
  MediaPlaybackRateButton, MediaPlayButton, MediaSeekBackwardButton, MediaSeekForwardButton,
  MediaTimeDisplay, MediaTimeRange, MediaVolumeRange,
} from 'media-chrome/react';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useMinimizedPlayback } from './playback-dock';

export type PlayerChapter = { seconds: number; label: string; labels: string[]; timeLabel: string };

export default function WatchPlayer({
  video, filename, theater = false, onTheater, chapters = [], currentTime = 0, emojiIds = {}, audio = false, live = false, children,
}: {
  video: RefObject<HTMLVideoElement | null>;
  filename: string;
  theater?: boolean;
  onTheater?: () => void;
  chapters?: PlayerChapter[];
  currentTime?: number;
  emojiIds?: DiscordEmojiIds;
  audio?: boolean;
  live?: boolean;
  children: ReactNode;
}) {
  const [captureError, setCaptureError] = useState(false);
  const [chaptersOpen, setChaptersOpen] = useState(false);
  const chapterTrigger = useRef<HTMLButtonElement>(null);
  const chapterDialogId = useId();
  const current = chapters.findLast(chapter => chapter.seconds <= currentTime);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [fullWindow, setFullWindow] = useState(false);
  const minimized = useMinimizedPlayback();

  useEffect(() => {
    const update = () => setNativeFullscreen(document.fullscreenElement === video.current?.closest('media-controller'));
    const exit = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && fullWindow && !chaptersOpen) {
        event.stopPropagation();
        setFullWindow(false);
      }
    };
    document.addEventListener('fullscreenchange', update);
    window.addEventListener('keydown', exit, true);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      window.removeEventListener('keydown', exit, true);
    };
  }, [chaptersOpen, fullWindow, video]);

  useEffect(() => {
    setChaptersOpen(false);
  }, [filename]);

  useEffect(() => {
    if (!minimized) return;
    setChaptersOpen(false);
    setFullWindow(false);
  }, [minimized]);

  function closeChapters() {
    setChaptersOpen(false);
    requestAnimationFrame(() => chapterTrigger.current?.focus());
  }

  async function toggleFullscreen() {
    if (fullWindow) {
      setFullWindow(false);
      return;
    }
    if (nativeFullscreen) {
      await document.exitFullscreen();
      return;
    }
    const media = video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    const container = media?.closest('media-controller');
    if (document.fullscreenEnabled && container?.requestFullscreen) {
      try {
        await container.requestFullscreen();
        return;
      } catch {
        // Embedded browsers can deny native fullscreen.
      }
    }
    if (media?.webkitEnterFullscreen) {
      try {
        media.webkitEnterFullscreen();
        return;
      } catch {
        // Keep the player usable inline when native fullscreen is unavailable.
      }
    }
    setFullWindow(true);
  }

  function captureFrame() {
    const media = video.current;
    if (!media || media.readyState < 2 || !media.videoWidth) {
      setCaptureError(true);
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = media.videoWidth;
    canvas.height = media.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      setCaptureError(true);
      return;
    }
    const seconds = Math.floor(media.currentTime);
    try {
      context.drawImage(media, 0, 0);
      canvas.toBlob(blob => {
        if (!blob) {
          setCaptureError(true);
          return;
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename + '-' + seconds + 's.png';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }, 'image/png');
      setCaptureError(false);
    } catch {
      setCaptureError(true);
    }
  }

  const fullscreen = nativeFullscreen || fullWindow;
  const fullscreenLabel = fullscreen ? 'Exit fullscreen' : 'Fullscreen';
  const theaterLabel = theater ? 'Exit theater mode' : 'Theater mode';

  return <>
    <MediaController className={fullWindow ? 'vault-player vault-player-full-window' : 'vault-player'} audio={audio} noAutohide>
      {children}
      <div className="vault-player-overlay" inert={chaptersOpen}>
        {!live && <MediaTimeRange className="vault-player-progress" />}
        <MediaControlBar className="vault-player-controls">
          <div className="vault-player-transport">
            <MediaPlayButton />
            {!live && <>
              <MediaSeekBackwardButton seekOffset={10} />
              <MediaSeekForwardButton seekOffset={10} />
              <MediaTimeDisplay showDuration />
            </>}
            {chapters.length > 0 && <button type="button" className="vault-chapter-trigger"
              ref={chapterTrigger} title={current?.label ?? 'Community tags'}
              aria-label={current ? 'Community tags: ' + current.label : 'Community tags'}
              aria-haspopup="dialog" aria-expanded={chaptersOpen} aria-controls={chaptersOpen ? chapterDialogId : undefined}
              onClick={() => setChaptersOpen(true)}>
              <span>{current ? <CommunityTagText labels={current.labels} emojiIds={emojiIds} /> : 'Community tags'}</span><ChevronRight size={15} />
            </button>}
          </div>
          <div className="vault-player-tools">
            <MediaMuteButton />
            <MediaVolumeRange className="vault-player-volume" />
            {!live && <MediaPlaybackRateButton rates={[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]} />}
            {!audio && <button type="button" className="vault-player-action" onClick={captureFrame}
            aria-label="Save video frame" title="Save video frame"><Camera size={19} /></button>}
            {!audio && onTheater && <button type="button" className="vault-player-action" onClick={onTheater} disabled={fullscreen}
            aria-label={theaterLabel} aria-pressed={theater} title={theaterLabel}>
            {theater ? <PanelsTopLeft size={19} /> : <RectangleHorizontal size={20} />}
            </button>}
            {!audio && <button type="button" className="vault-player-action" onClick={toggleFullscreen}
            aria-label={fullscreenLabel} aria-pressed={fullscreen} title={fullscreenLabel}>
            {fullscreen ? <Minimize size={19} /> : <Maximize size={19} />}
            </button>}
          </div>
        </MediaControlBar>
      </div>
      {!minimized && chaptersOpen && chapters.length > 0 && <div slot="dialog" className="vault-chapter-layer"
        onClick={event => { if (event.target === event.currentTarget) closeChapters(); }}>
        <FocusTrap>
          <section id={chapterDialogId} className="vault-chapter-menu" role="dialog" aria-modal="true"
            aria-labelledby={chapterDialogId + '-title'}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeChapters();
              }
            }}>
            <header className="vault-chapter-header">
              <h2 id={chapterDialogId + '-title'}>Community tags</h2>
              <button type="button" onClick={closeChapters} aria-label="Close community tags"><X size={20} /></button>
            </header>
            <div className="vault-chapter-options">
              {chapters.map((chapter, index) => <button type="button" key={index}
                aria-current={chapter === current ? 'time' : undefined}
                data-autofocus={chapter === current || (!current && index === 0) || undefined}
                onClick={() => {
                  if (video.current) video.current.currentTime = chapter.seconds;
                  closeChapters();
                }}>
                <time>{chapter.timeLabel}</time><CommunityTagText labels={chapter.labels} emojiIds={emojiIds} />
              </button>)}
            </div>
          </section>
        </FocusTrap>
      </div>}
    </MediaController>
    {captureError && <p className="watch-player-status" role="status">A video frame isn’t ready to save. Try again once the image loads.</p>}
  </>;
}
