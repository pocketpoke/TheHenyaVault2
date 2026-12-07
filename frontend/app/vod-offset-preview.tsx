'use client';

import { SegmentedControl } from '@mantine/core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Recording } from './catalog';
import CommunityTagText, { plainCommunityTag } from './community-tag-text';
import EmoteImage from './emote-image';
import type { DiscordEmojiIds } from './discord-emojis';
import type { ChatFragment } from './twitch-replay';
import { timestamp } from './stream-card';
import WatchPlayer from './watch-player';
import type { VodFields } from './vod-edit-types';
import { offsetChat, replayChatUrl, replaySeconds } from './chat-timing';

type ChatMessage = { seconds: number; author: string; text: string; fragments?: ChatFragment[] };

export function VodOffsetPreview({ recording, fields, emojiIds, sample, initialTime }: {
  recording: Recording; fields: VodFields; emojiIds: DiscordEmojiIds; sample: boolean; initialTime: number;
}) {
  const player = useRef<HTMLVideoElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  const [chat, setChat] = useState<ChatMessage[] | null>();
  const [tab, setTab] = useState('chat');
  const excerpt = sample ? 600 : 0;
  const sampleUrl = sample ? '/sample?platform=' + recording.platform.toLowerCase() : null;
  const query = new URLSearchParams({ recording: recording.id });
  const video = sampleUrl ? sampleUrl + '&kind=video&excerpt=tagged' : '/api/live/video?' + query;
  const chatUrl = replayChatUrl(recording, sampleUrl);

  useEffect(() => {
    if (!chatUrl) return;
    const controller = new AbortController();
    fetch(chatUrl, { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error('Chat unavailable');
      return response.json();
    }).then(messages => { if (!controller.signal.aborted) setChat(messages); })
      .catch(() => { if (!controller.signal.aborted) setChat(null); });
    return () => controller.abort();
  }, [chatUrl]);

  const chapters = useMemo(() => fields.tags.map(tag => {
    const seconds = replaySeconds(tag.t, fields.tagsOffset, excerpt);
    return { seconds, labels: tag.labels, label: plainCommunityTag(tag.labels), timeLabel: timestamp(Math.max(0, seconds)) };
  }).filter(tag => tag.label && tag.seconds >= 0 && (!duration || tag.seconds < duration))
    .sort((a, b) => a.seconds - b.seconds), [fields.tags, fields.tagsOffset, duration, excerpt]);
  const activeTag = chapters.findLast(tag => tag.seconds <= time);
  const adjustedChat = useMemo(() => offsetChat(chat, fields.chatOffset, excerpt)
    .filter(message => !duration || message.seconds < duration), [chat, duration, excerpt, fields.chatOffset]);
  const upcoming = adjustedChat.findIndex(message => message.seconds > time);
  const end = upcoming < 0 ? adjustedChat.length : upcoming;
  const visibleChat = adjustedChat.slice(Math.max(0, end - 7), end);

  useLayoutEffect(() => {
    const list = timeline.current;
    if (tab === 'chat' && list) list.scrollTop = list.scrollHeight;
  }, [tab, adjustedChat, end]);

  function seek(seconds: number) {
    if (player.current && duration) player.current.currentTime = Math.min(seconds, duration);
  }

  return <section className="vod-offset-preview" aria-label="Offset preview">
    <div className="vod-offset-video">
      {failed ? <p className="muted">This recording is unavailable for playback.</p> :
        <WatchPlayer video={player} filename="vod-offset-preview" chapters={chapters} currentTime={time} emojiIds={emojiIds}>
          <video ref={player} slot="media" src={video} poster={fields.thumbnail ?? undefined} preload="metadata" playsInline
            aria-label="Offset preview video" onError={() => setFailed(true)}
            onLoadedMetadata={event => {
              const element = event.currentTarget;
              setDuration(element.duration);
              if (initialTime > 0 && initialTime < element.duration) element.currentTime = initialTime;
              setTime(element.currentTime);
            }}
            onTimeUpdate={event => setTime(event.currentTarget.currentTime)}
            onSeeked={event => setTime(event.currentTarget.currentTime)} />
        </WatchPlayer>}
    </div>
    <div className="vod-offset-replay">
      <SegmentedControl fullWidth value={tab} onChange={setTab} aria-label="Offset preview panel"
        data={[{ label: 'Chat replay', value: 'chat' }, { label: 'Community tags', value: 'tags' }]} />
      <div className="vod-offset-timeline" ref={timeline}>
        {tab === 'chat' ? (visibleChat.length ? visibleChat.map((message, index) => <div
          key={message.seconds + ':' + index} className="chat-message">
          <button type="button" className="timeline-seek" onClick={() => seek(message.seconds)} disabled={!duration}>{timestamp(message.seconds)}</button>
          <span><b>{message.author}</b> {message.fragments?.map((fragment, i) => fragment.emote
            ? <EmoteImage key={i} src={fragment.emote} text={fragment.text} /> : fragment.text) ?? message.text}</span>
        </div>) : <p className="muted">{!chatUrl || chat === null ? 'No chat replay is available.' : chat ? 'Chat appears here as the video plays.' : 'Loading chat replay…'}</p>)
          : (chapters.length ? chapters.map((tag, index) => <div key={index} className="timeline-item" aria-current={tag === activeTag ? 'time' : undefined}>
            <button type="button" className="timeline-seek" onClick={() => seek(tag.seconds)} disabled={!duration}>{tag.timeLabel}</button>
            <CommunityTagText labels={tag.labels} emojiIds={emojiIds} />
          </div>) : <p className="muted">No community tags in this playback range.</p>)}
      </div>
    </div>
  </section>;
}
