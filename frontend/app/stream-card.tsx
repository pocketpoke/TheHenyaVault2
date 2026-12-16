'use client';

import { Clapperboard, Play } from 'lucide-react';
import Link from 'next/link';
import { useId } from 'react';
import type { Recording, Stream } from './catalog';
import type { AccountOverviewData } from './accounts';
import { getStreamFeatures, streamFeatureLabels, type StreamSummary } from './stream-summary';
import { QueueToggle } from './vod-queue';
import { preferredStreamThumbnail } from './stream-thumbnail';

export function date(value: string) {
  return new Date(value + 'T12:00:00Z').toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
}
export function timestamp(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), Math.floor(seconds % 60)]
    .map((value, i) => i ? String(value).padStart(2, '0') : String(value)).join(':');
}

export function RecordingStreamCard({ stream, vodId, source, youtubeIndex, meta, progress }: {
  stream: Stream; vodId: string; source?: string; youtubeIndex?: string; meta?: string;
  progress?: { seconds: number; duration: number };
}) {
  const recordings = stream.recordings.filter(recording => recording.vodId === vodId);
  const recording = recordings.find(item => item.platform.toLowerCase() === source &&
    (source !== 'youtube' || !youtubeIndex || youtubeIndex === item.youtubeIndex)) ?? recordings[0];
  const query = new URLSearchParams();
  if (source === 'twitch' || source === 'youtube') query.set('source', source);
  if (source === 'youtube' && youtubeIndex) query.set('yt', youtubeIndex);
  const href = '/vods/' + encodeURIComponent(vodId) + (query.size ? '?' + query : '');
  return <StreamCard stream={stream} recording={recording} href={href} meta={meta} progress={progress} />;
}

export function WatchProgressCard({ stream, entry }: { stream: Stream; entry: AccountOverviewData['progress'][number] }) {
  const watched = [Math.floor(entry.current_time / 60), String(Math.floor(entry.current_time % 60)).padStart(2, '0')].join(':');
  return <RecordingStreamCard stream={stream} vodId={entry.vod_id} source={entry.source}
    youtubeIndex={entry.yt_index} meta={watched + ' watched'}
    progress={{ seconds: entry.current_time, duration: entry.duration }} />;
}

export function StreamCard({ stream, recording, href, meta, progress }: {
  stream: Stream | StreamSummary; recording?: Recording; href?: string; meta?: string;
  progress?: { seconds: number; duration: number };
}) {
  const available = getStreamFeatures(stream);
  const features = (Object.keys(streamFeatureLabels) as (keyof typeof streamFeatureLabels)[])
    .filter(feature => available[feature]);
  const duration = stream.durationSeconds;
  const displayDuration = duration === null ? null : duration >= 3600
    ? timestamp(duration)
    : Math.floor(duration / 60) + ':' + String(Math.floor(duration % 60)).padStart(2, '0');
  const titleId = useId();
  const title = recording?.title ?? stream.title;
  const thumbnail = 'recordings' in stream ? preferredStreamThumbnail(stream.recordings, recording) : stream.thumbnail;
  const progressDuration = progress?.duration || duration || 0;

  return <div className={stream.private ? 'stream-card-shell private-vod-card' : 'stream-card-shell'}>
    <Link className="media-card stream-card" href={href ?? '/vods/' + stream.number} prefetch={false} aria-labelledby={titleId}>
      <div className="cover">
        {thumbnail ? <img src={thumbnail} alt="" loading="lazy" /> : <Clapperboard />}
        <span className="cover-play" aria-hidden="true"><Play size={18} fill="currentColor" /></span>
        {displayDuration && <span className="cover-duration" aria-label={'Duration ' + displayDuration}>{displayDuration}</span>}
        {stream.private && <span className="private-vod-label">Private</span>}
        {progress && progressDuration > 0 && <progress className="stream-watch-progress" aria-label="Watch progress"
          value={Math.min(progress.seconds, progressDuration)} max={progressDuration} />}
      </div>
      <h3 id={titleId}>{title}</h3>
      <p>{date(stream.date)}<span>·</span>Stream {stream.number}{meta && <><span>·</span>{meta}</>}</p>
      {(stream.categories.length > 0 || features.length > 0) && <div className="stream-card-details">
        {stream.categories.length > 0 && <div className="stream-card-detail-group">
          <strong>Categories</strong>
          <ul>{stream.categories.map(category => <li key={category}>{category}</li>)}</ul>
        </div>}
        {features.length > 0 && <div className="stream-card-detail-group">
          <strong>Available</strong>
          <ul>{features.map(feature => <li key={feature}>{streamFeatureLabels[feature]}</li>)}</ul>
        </div>}
      </div>}
    </Link>
    {!stream.private && <QueueToggle item={stream} compact />}
  </div>;
}
