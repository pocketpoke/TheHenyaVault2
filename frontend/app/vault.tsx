'use client';

import { ActionIcon, Badge, Button, Drawer, Group, SegmentedControl, useMantineColorScheme } from '@mantine/core';
import { useLocalStorage, useMediaQuery } from '@mantine/hooks';
import { BarChart3, CalendarDays, ChevronLeft, ChevronRight, CirclePlay, Clapperboard, ExternalLink, Hand, House, Image as ImageIcon, Menu, MessageSquare, Moon, Music2, Pencil, Play, Radio, Repeat, Shirt, Sun, UserRound } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { version } from '../package.json';
import { defaultReleases, releaseHref, releaseThumbnail, songsAndCovers, type MusicRelease } from './music-releases';
import { MusicEditorButton } from './music-editor';
import { GlobalSearch, SearchResults } from './global-search';
import type { SearchHit } from './search-types';
import CategoryFilters from './category-filters';
import CommunityTagText, { plainCommunityTag } from './community-tag-text';
import EmoteImage from './emote-image';
import type { DiscordEmojiIds } from './discord-emojis';
import WatchPlayer, { type PlayerChapter } from './watch-player';
import WatchActions, { ShareAction } from './watch-actions';
import { StreamCard, date, timestamp } from './stream-card';
import { ModelDetail, ModelGallery } from './model-gallery';
import { KaraokeGallery, KaraokePlayer, songHref } from './karaoke';
import { Pictures } from './pictures';
import { Headpat } from './headpat';
import { LivePage } from './live-page';
import { VodEditor } from './vod-editor';
import { offsetChat, replayChatUrl, replaySeconds } from './chat-timing';
import { ArchiveStats } from './archive-stats';
import { NextQueuedVod, OpenVodQueue, QueueToggle, queueHref, useVodQueue } from './vod-queue';
import { LatestVod, VaultHome } from './home-page';
import { AccountForm, AccountOverview, AccountSettings } from './account-panel';
import { RecorderAdmin } from './recorder-admin';
import { FavoriteButton, useWatchActivity } from './account-controls';
import type { AccountOverviewData, PlaybackSource, SavedProgress } from './accounts';
import type { ChatFragment } from './twitch-replay';
import StreamFilters, { emptyFilters, matchesFilters, type Filters } from './stream-filters';
import type { Annotation, Model, Picture, Recording, Song, Stream } from './catalog';

type Section = 'home' | 'streams' | 'live' | 'models' | 'music' | 'pictures' | 'headpat' | 'stats';
type ChatMessage = { seconds: number; author: string; text: string; fragments?: ChatFragment[] };

type Details = { tags: Annotation[]; categories: { name: string }[]; tagsOffset: number; chatOffset: number; discordEmojiIds: DiscordEmojiIds };
const sections = [{ id: 'home', label: 'Home', icon: House }, { id: 'streams', label: 'Streams', icon: Clapperboard },
  { id: 'models', label: 'Models', icon: Shirt }, { id: 'music', label: 'Music', icon: Music2 },
  { id: 'pictures', label: 'Pictures', icon: ImageIcon }, { id: 'headpat', label: 'Headpat', icon: Hand },
  { id: 'live', label: '24/7 Replay', icon: Repeat }, { id: 'stats', label: 'Statistics', icon: BarChart3 }] as const;
const brand = (filename: string) => asset('branding', filename);
const sectionPaths = { home: '/', streams: '/vods', live: '/live', models: '/models', music: '/music', pictures: '/pictures', headpat: '/headpat', stats: '/stats' };

function SidebarContents({ section, onNavigate, onThemeToggle, collapsed = false, canManageAccounts, onRecorder }: {
  section?: Section; onNavigate: () => void; onThemeToggle: () => void; collapsed?: boolean;
  canManageAccounts?: boolean; onRecorder: boolean;
}) {
  return <>
    <nav aria-label="Archive">{sections.map(item =>
      <Fragment key={item.id}>
        <Link href={sectionPaths[item.id]} prefetch={false} className={section === item.id ? 'active' : ''}
          aria-label={item.label} title={collapsed ? item.label : undefined}
          aria-current={section === item.id ? 'page' : undefined} onClick={onNavigate}>
          <item.icon size={19} strokeWidth={1.7} aria-hidden="true" /><span>{item.label}</span>
        </Link>
        {item.id === 'pictures' && <hr className="sidebar-nav-divider" />}
      </Fragment>)}
      <hr className="sidebar-nav-divider" />
      <a href="https://discord.gg/74mTnz7dCH" target="_blank" rel="noopener noreferrer"
        aria-label="Discord" title={collapsed ? 'Discord' : undefined} onClick={onNavigate}>
        <MessageSquare size={19} strokeWidth={1.7} aria-hidden="true" /><span>Discord</span>
      </a>
      {canManageAccounts && <>
        <hr className="sidebar-nav-divider" />
        <Link href="/admin/recorder" prefetch={false} className={onRecorder ? 'active' : ''}
          aria-label="Live Recorder" title={collapsed ? 'Live Recorder' : undefined}
          aria-current={onRecorder ? 'page' : undefined} onClick={onNavigate}>
          <Radio size={19} strokeWidth={1.7} aria-hidden="true" /><span>Live Recorder</span>
        </Link>
      </>}
    </nav>
    <div className="sidebar-bottom">
      <Button className="sidebar-theme" variant="default" fullWidth aria-label="Toggle light and dark mode"
        title={collapsed ? 'Toggle light and dark mode' : undefined} onClick={onThemeToggle}>
        <Moon className="theme-moon" size={17} aria-hidden="true" /><span className="theme-moon">Dark mode</span>
        <Sun className="theme-sun" size={17} aria-hidden="true" /><span className="theme-sun">Light mode</span>
      </Button>
      <div className="sidebar-foot">
        <strong>The Henya Vault<sup className="brand-exponent">2</sup></strong>
        <span>Version: {version}</span>
      </div>
    </div>
  </>;
}

function asset(kind: string, path: string) {
  return '/assets?' + new URLSearchParams({ kind, path });
}
function streamsHref(categories: string[]) {
  const query = new URLSearchParams();
  for (const category of categories) query.append('category', category);
  return '/vods' + (categories.length ? '?' + query : '');
}

function external(url: string | null) {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : undefined;
  } catch { return undefined; }
}

function Watch({ stream, streams, initialRecording, initialTime, fromProgress, signedIn, useWatchSample, queuePlayback, canEditVods }: {
  stream: Stream; streams: Stream[]; initialRecording: string | null; initialTime: number; fromProgress: boolean; signedIn: boolean;
  useWatchSample: boolean;
  queuePlayback: boolean;
  canEditVods?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const router = useRouter();
  const { items } = useVodQueue();
  const queueIndex = queuePlayback ? items.findIndex(item => item.number === stream.number) : -1;
  const nextQueued = queueIndex >= 0 ? items[queueIndex + 1] : undefined;
  const [selected, setSelected] = useState(() =>
    stream.recordings.find(item => item.id === initialRecording)?.id ?? stream.recordings[0]?.id);
  const [panel, setPanel] = useState('chat');
  const [details, setDetails] = useState<Details | null>(null);
  const [failed, setFailed] = useState(false);
  const record = stream.recordings.find(item => item.id === selected);
  const samplePlatform = useWatchSample && stream.number === 813 && record && record.part === null
    ? record.platform.toLowerCase()
    : null;
  const sampleUrl = samplePlatform ? '/sample?platform=' + samplePlatform : null;
  const chatUrl = replayChatUrl(record, sampleUrl);
  const videoUrl = sampleUrl ? sampleUrl + '&kind=video&excerpt=tagged'
    : record ? '/api/live/video?' + new URLSearchParams({ recording: record.id }) : null;
  const excerptStart = sampleUrl ? 600 : 0;
  const player = useRef<HTMLVideoElement>(null);
  const chatList = useRef<HTMLDivElement>(null);
  const resume = useRef({ seconds: initialTime, playing: true, rate: 1, volume: 1, muted: false, fromProgress });
  const [theater, setTheater] = useState(false);
  const activePanel = theater ? 'chat' : panel;
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [videoError, setVideoError] = useState(false);
  const [chat, setChat] = useState<ChatMessage[] | null>(null);
  const [chatError, setChatError] = useState(false);
  const chatOffset = details?.chatOffset ?? 0;
  const chapters = useMemo<PlayerChapter[]>(() => details?.tags
    .map(tag => ({
      seconds: replaySeconds(tag.t, details.tagsOffset, excerptStart),
      labels: tag.labels,
      label: plainCommunityTag(tag.labels),
    }))
    .filter(chapter => chapter.label && (!sampleUrl || (chapter.seconds >= 0 && chapter.seconds < duration)))
    .sort((a, b) => a.seconds - b.seconds)
    .map(chapter => ({ ...chapter, timeLabel: timestamp(chapter.seconds) })) ?? [],
    [details, duration, excerptStart, sampleUrl]);
  const adjustedChat = useMemo(() => details ? offsetChat(chat, chatOffset, excerptStart) : [],
    [chat, details, chatOffset, excerptStart]);
  const messages = adjustedChat.filter(message => message.seconds <= time).slice(-80);
  const lastMessage = messages.length ? messages.at(-1)?.seconds : null;
  const nextStreams = useMemo(() => streams.filter(item => item.number > stream.number)
    .sort((a, b) => a.number - b.number).slice(0, 4), [streams, stream.number]);
  const [randomStreams, setRandomStreams] = useState<Stream[]>([]);
  const moreStreams = nextStreams.length ? nextStreams : randomStreams;
  useEffect(() => {
    if (nextStreams.length) return;
    const remaining = streams.filter(item => item.number !== stream.number);
    setRandomStreams(Array.from({ length: Math.min(4, remaining.length) }, () =>
      remaining.splice(Math.floor(Math.random() * remaining.length), 1)[0]));
  }, [nextStreams, streams, stream.number]);
  useEffect(() => {
    const video = player.current;
    if (!video) return;
    function restorePlayback() {
      const { seconds, playing, rate, volume, muted } = resume.current;
      const nextTime = resume.current.fromProgress && seconds >= video.duration - 1 ? 0 : Math.min(seconds, video.duration);
      setDuration(video.duration);
      setTime(nextTime);
      video.playbackRate = rate;
      video.volume = volume;
      video.muted = muted;
      video.currentTime = nextTime;
      if (playing && nextTime < video.duration) void video.play().catch(() => {});
    }
    if (video.readyState >= 1) restorePlayback();
    else video.addEventListener('loadedmetadata', restorePlayback, { once: true });
    return () => video.removeEventListener('loadedmetadata', restorePlayback);
  }, [selected, videoError, editing]);
  useWatchActivity(player, signedIn && !videoError && !editing ? selected : undefined, Boolean(sampleUrl));
  useEffect(() => {
    if (!selected || editing) return;
    const controller = new AbortController();
    setFailed(false);
    fetch('/recording?' + new URLSearchParams({ id: selected }), { cache: 'no-store', signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Recording unavailable');
        return response.json();
      }).then(data => { if (!controller.signal.aborted) setDetails(data); }).catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [selected, stream, editing]);
  useEffect(() => {
    if (!chatUrl) return;
    const controller = new AbortController();
    fetch(chatUrl, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Chat unavailable');
        return response.json();
      }).then(data => { if (!controller.signal.aborted) setChat(data); }).catch(() => {
        if (!controller.signal.aborted) setChatError(true);
      });
    return () => controller.abort();
  }, [chatUrl]);

  useEffect(() => {
    const list = chatList.current;
    if (list && activePanel === 'chat') list.scrollTop = list.scrollHeight;
  }, [lastMessage, activePanel]);

  useEffect(() => {
    if (!theater) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.fullscreenElement) setTheater(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [theater]);

  function choose(item: Recording) {
    if (item.id === selected) return;
    const video = player.current;
    if (video && video.readyState >= 1) {
      resume.current = {
        seconds: video.currentTime, playing: !video.paused && !video.ended,
        rate: video.playbackRate, volume: video.volume, muted: video.muted, fromProgress: false,
      };
    }
    setDuration(0);
    setVideoError(false);
    setChat(null);
    setChatError(false);
    setDetails(null);
    setFailed(false);
    setSelected(item.id);
  }

  if (editing && canEditVods && selected) return <VodEditor stream={stream} initialRecording={selected}
    initialTime={resume.current.seconds} useWatchSample={useWatchSample} onClose={() => { setDetails(null); setEditing(false); }} />;

  return <div className={theater ? 'watch-page watch-theater' : 'watch-page'}>
    <Link className="back" href="/vods" prefetch={false}><ChevronLeft size={17} /> All streams</Link>
    <div className="watch">
      <div>
        <div className={stream.private ? 'private-vod-player' : undefined}>
        {videoUrl && !videoError ? <WatchPlayer video={player} theater={theater}
          filename={'henya-' + stream.number + '-' + record?.platform.toLowerCase()} onTheater={() => setTheater(value => !value)}
          chapters={chapters} currentTime={time} emojiIds={details?.discordEmojiIds ?? {}}>
          <video key={selected} ref={player} slot="media" src={videoUrl}
            poster={record?.thumbnail ?? undefined} aria-label={record?.platform + ' video'} playsInline
            preload="metadata"
            onTimeUpdate={event => setTime(event.currentTarget.currentTime)}
            onSeeked={event => setTime(event.currentTarget.currentTime)}
            onEnded={() => { if (nextQueued) router.push(queueHref(nextQueued.number)); }}
            onError={() => { setVideoError(true); setTheater(false); }} />
        </WatchPlayer> : <div className="player" style={{ backgroundImage: record?.thumbnail ? 'url("' + record.thumbnail + '")' : undefined }}>
          <div className="player-content">
            <CirclePlay size={46} strokeWidth={1.5} />
            <strong>{videoError ? 'This video could not be played.' : 'Video unavailable.'}</strong>
            {external(record?.source ?? null) && <Button component="a" href={external(record?.source ?? null)} target="_blank" rel="noreferrer" rightSection={<ExternalLink size={15} />}>Open original</Button>}
          </div>
        </div>}
        </div>
        <div className="watch-metadata">
          <h1 className="watch-title">{record?.title || stream.title}</h1>
          <p className="muted">{date(stream.date)} · Stream {stream.number}</p>
          {stream.private && <Badge variant="default">Private VOD</Badge>}
          <Group gap={10} mt="md" justify="space-between">
            <Group gap={8}>{(details ? details.categories.map(category => category.name) : stream.categories).map(category =>
              <Badge component={Link} prefetch={false} key={category} href={streamsHref([category])}
                className="watch-category-link" variant="light" color="violet">{category}</Badge>)}</Group>
            <Group className="vod-actions" gap={7}>
              {canEditVods && selected && <Button size="compact-sm" variant="default" radius="xl"
                leftSection={<Pencil size={15} aria-hidden="true" />} onClick={() => {
                const video = player.current;
                if (video?.readyState >= 1) {
                  resume.current = { seconds: video.currentTime, playing: !video.paused && !video.ended,
                    rate: video.playbackRate, volume: video.volume, muted: video.muted, fromProgress: false };
                  video.pause();
                }
                setTheater(false);
                setEditing(true);
              }}>Edit</Button>}
              {signedIn && record && <FavoriteButton key={record.vodId} kind="vod" id={record.vodId} />}
              {!stream.private && <QueueToggle item={stream} />}
              {nextQueued && <NextQueuedVod item={nextQueued} />}
              <WatchActions stream={stream.number} recording={selected} samplePlatform={samplePlatform}
                videoDownload={videoUrl && !videoError ? videoUrl + '&download=1' : null}
                chatDownload={chatUrl && !chatError ? chatUrl + '&download=1' : null}
                duration={duration} getTime={() => player.current?.currentTime ?? 0} />
            </Group>
          </Group>
        </div>
      </div>
      <aside className="watch-aside">
        <SegmentedControl className="watch-panel-tabs" fullWidth aria-label="Replay panel"
          value={panel} onChange={setPanel}
          data={[{ label: 'Chat replay', value: 'chat' }, { label: 'Community tags', value: 'tags' }]} />
                {theater && <h2>Chat replay</h2>}
        <div className="timeline" ref={chatList}>
          {activePanel === 'tags' ? <>
            {chapters.length ? chapters.map((item, i) => {
              const { seconds, timeLabel, labels } = item;
              return <div key={i} className="timeline-item">
                {seconds < duration ? <button className="timeline-seek" aria-label={'Seek to ' + timeLabel} onClick={() => {
                  if (player.current) player.current.currentTime = seconds;
                }}>{timeLabel}</button> : <time>{timeLabel}</time>}
                <CommunityTagText labels={labels} emojiIds={details?.discordEmojiIds ?? {}} interactive />
              </div>;
            }) : <p className="muted">{failed ? 'Recording metadata is unavailable.' : details ? 'No community tags available.' : 'Loading community tags…'}</p>}
          </> : chatUrl ? <>
            {messages.length ? messages.map((message, i) =>
              <div className="chat-message" key={message.seconds + ':' + i}>
                <time>{timestamp(message.seconds)}</time>
                <span><b>{message.author}</b> {message.fragments?.map((fragment, index) => fragment.emote
                  ? <EmoteImage key={fragment.emote + ':' + index} src={fragment.emote} text={fragment.text} />
                  : fragment.text) ?? message.text}</span>
              </div>
            ) : <p className="muted">{chatError || failed ? 'Chat replay could not be loaded.' : !chat || !details ? 'Loading chat replay…' : 'Chat appears here as the video plays.'}</p>}
          </> : <p className="muted"><MessageSquare size={17} /> {record?.chat ? 'Chat replay is currently unavailable.' : 'No chat replay is listed for this recording.'}</p>}
        </div>
        {stream.recordings.length > 0 && <div className="source-list" role="group" aria-label="Playback source">
          {stream.recordings.map((item, i) => <button key={item.id} type="button"
            className={item.id === selected ? 'selected' : ''} aria-pressed={item.id === selected}
            onClick={() => choose(item)}>
            <img src={'/platforms/' + item.platform.toLowerCase() + '.svg'} width={16} height={16} alt="" /><span>{item.platform}{item.part !== null ? ' · Part ' + item.part : ''}</span>
            {stream.recordings.filter(other => other.platform === item.platform && other.part === item.part).length > 1 &&
              <small>{item.title || 'Source ' + (i + 1)}</small>}
          </button>)}
        </div>}
              </aside>
    </div>
    {moreStreams.length > 0 && <div className="watch-related">
      <div className="section-heading"><h2>More streams</h2></div>
      <div className="media-grid">{moreStreams.map(item => <StreamCard key={item.number} stream={item} />)}</div>
    </div>}
  </div>;
}

export default function Vault({ streams, models, songs, releases = defaultReleases, pictures, username, activity, savedProgress, preferredSource = 'twitch', searchHits, homePictures, homeProgress, useWatchSample = false,
  canManageAccounts }: {
  streams: Stream[]; models: Model[]; songs: Song[]; pictures?: Picture[]; username?: string; activity?: AccountOverviewData;
  releases?: MusicRelease[];
  savedProgress?: SavedProgress[]; searchHits?: SearchHit[]; homePictures?: string[];
  homeProgress?: AccountOverviewData['progress'];
  canManageAccounts?: boolean;
  preferredSource?: PlaybackSource;
  useWatchSample?: boolean;
}) {
  const route = usePathname();
  const query = useSearchParams();
  const router = useRouter();
  const searchQuery = query.get('q') ?? '';
  const categories = [...new Set(query.getAll('category').filter(Boolean))];
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [order, setOrder] = useState('Newest');
  const [limit, setLimit] = useState(16);
  const moreStreams = useRef<HTMLDivElement>(null);
  const [mobile, setMobile] = useState(false);
  const smallScreen = useMediaQuery('(max-width: 680px)');
  const [collapsed, setCollapsed] = useLocalStorage({ key: 'vault-sidebar-collapsed', defaultValue: false });
  const [musicFilter, setMusicFilter] = useState('All');
  const { toggleColorScheme } = useMantineColorScheme({ keepTransitions: true });
  useEffect(() => {
    if (route !== '/') return;
    function migrateHash() {
      const [path, legacyQuery] = window.location.hash.slice(1).split('?');
      const [legacySection, ...segments] = path.split('/');
      if (legacySection !== 'home' && Object.hasOwn(sectionPaths, legacySection) && segments.every(segment => {
        try {
          const decoded = decodeURIComponent(segment);
          return decoded && !['.', '..'].includes(decoded) && !/[\\/]/.test(decoded);
        } catch { return false; }
      })) {
        const destination = sectionPaths[legacySection as Section] + (segments.length ? '/' + segments.join('/') : '');
        router.replace(destination + (legacyQuery ? '?' + legacyQuery : ''));
      }
    }
    migrateHash();
  }, [route, router]);
  useEffect(() => { setMobile(false); setLimit(16); }, [route]);
  const [, sectionName, encodedDetail, mode] = route.split('/');
  const onAccount = sectionName === 'account';
  const onAdmin = sectionName === 'admin';
  const onRecorder = route === '/admin/recorder';
  const detail = encodedDetail ? decodeURIComponent(encodedDetail) : undefined;
  const section: Section = sections.find(item => item.id === sectionName)?.id ?? (route === '/' ? 'home' : 'streams');
  const onSearch = sectionName === 'search';
  const narrowed = searchQuery.trim().toLowerCase();
  const latestStream = streams.find(stream => !stream.private);
  const matchingReleases = releases.filter(item =>
    [item.title, item.collaborators].some(value => value?.toLowerCase().includes(narrowed)));
  const matchingKaraoke = songs.filter(song => `${song.title} ${song.artist}`.toLowerCase().includes(narrowed));
  const musicCount = (musicFilter === 'Karaoke' ? 0 : matchingReleases.length) +
    (musicFilter === songsAndCovers ? 0 : matchingKaraoke.length);
  const selectedStream = section === 'streams' && detail ? streams.find(item =>
    String(item.number) === detail || item.recordings.some(recording => recording.vodId === detail)) : null;
  const legacyRecordings = selectedStream?.recordings.filter(recording => recording.vodId ===
    (selectedStream.recordings.some(item => item.vodId === detail) ? detail : selectedStream.recordings[0]?.vodId)) ?? [];
  const legacyYouTube = legacyRecordings.filter(recording => recording.platform === 'YouTube');
  const requestedSource = query.get('source') ?? preferredSource;
  const legacySource = requestedSource === 'youtube' && legacyYouTube.length
    ? legacyYouTube.find(recording => recording.youtubeIndex === query.get('yt')) ?? legacyYouTube[0]
    : legacyRecordings.find(recording => recording.platform === 'Twitch') ?? legacyRecordings[0];
  const timestampParam = Number(query.get('t'));
  const initialTime = Number.isFinite(timestampParam) && timestampParam > 0 ? timestampParam : 0;
  const hasTimestamp = query.has('t');
  const matchProgress = (recording: Recording, progress: SavedProgress) => recording.vodId === progress.vod_id &&
    recording.platform.toLowerCase() === progress.source && recording.youtubeIndex === progress.yt_index;
  const recent = !hasTimestamp && !query.has('source') && !query.has('recording') && savedProgress?.map(progress =>
    selectedStream?.recordings.find(recording => (detail === String(selectedStream.number) || recording.vodId === detail) && matchProgress(recording, progress)))
    .find(Boolean);
  const initialRecording = query.get('recording') ?? (recent || legacySource)?.id ?? null;
  const chosen = selectedStream?.recordings.find(recording => recording.id === initialRecording) ?? selectedStream?.recordings[0];
  const progress = !hasTimestamp && chosen ? savedProgress?.find(entry => matchProgress(chosen, entry)) : undefined;
  const resumeTime = useWatchSample && selectedStream?.number === 813 && progress ? Math.max(0, progress.current_time - 600) : initialTime;
  const selectedModel = section === 'models' && detail ? models.find(item => item.slug === detail) : null;
  const selectedSong = section === 'music' && detail
    ? songs.find(song => song.folder === detail) ?? songs[Number(detail)]
    : null;
  const selectedRelease = section === 'music' && detail === 'releases' && mode
    ? releases.find(item => item.videoId === mode) : null;
  const songMode = mode === 'audio' || (!mode && selectedSong && !selectedSong.video) ? 'audio' : 'video';
  const featuredTracks = useMemo(() => [
    ...releases.map(item => ({
      title: item.title, image: releaseThumbnail(item.videoId),
      href: 'https://www.youtube.com/watch?v=' + item.videoId, kind: item.kind,
      action: 'Watch on YouTube', external: true,
    })),
    ...songs.filter(song => song.video || song.audio).map(song => ({
      title: song.title, image: song.image, href: songHref(song, song.video ? 'video' : 'audio'),
      kind: song.artist ? `Karaoke · Originally by ${song.artist}` : 'Karaoke',
      action: song.video ? 'Watch karaoke' : 'Listen to karaoke', external: false,
    })),
  ], [songs, releases]);
  const onMusicCatalog = section === 'music' && !selectedSong && !selectedRelease;
  const [featuredTrack, setFeaturedTrack] = useState<(typeof featuredTracks)[number]>();
  useEffect(() => {
    if (onMusicCatalog) setFeaturedTrack(featuredTracks[Math.floor(Math.random() * featuredTracks.length)]);
  }, [onMusicCatalog, featuredTracks]);
  const categoryOptions = useMemo(() => {
    // The catalog is ordered newest first. Each category's first occurrence sets its recency.
    const recent = [...new Set(streams.flatMap(stream => stream.categories))];
    return {
      recent: recent.slice(0, 32),
      available: recent.toSorted((a, b) => a.localeCompare(b)),
    };
  }, [streams]);
  const results = streams.filter(item => matchesFilters(item, filters) &&
    categories.every(category => item.categories.includes(category)) &&
    (!narrowed || [item.number, item.title, item.date, ...item.categories, ...item.recordings.map(record => record.title)].some(value => String(value).toLowerCase().includes(narrowed))));
  if (order === 'Oldest') results.reverse();
  const totalResults = results.length;
  useEffect(() => {
    const marker = moreStreams.current;
    if (!marker) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setLimit(current => current === limit ? Math.min(current + 16, totalResults) : current);
      }
    }, { rootMargin: '0px 0px 350px 0px' });
    observer.observe(marker);
    return () => observer.disconnect();
  }, [limit, totalResults, route]);
  const changeCategories = (next: string[]) => {
    setLimit(16);
    if (section === 'streams' && !detail) {
      const url = new URL(streamsHref(next), window.location.origin);
      if (searchQuery) url.searchParams.set('q', searchQuery);
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  };
  const clearCategories = () => changeCategories([]);
  const toggleCategory = (category: string) => {
    changeCategories(categories.includes(category) ? categories.filter(item => item !== category) : [...categories, category]);
  };
  const chooseSection = () => { setLimit(16); setFilters(emptyFilters); setMobile(false); };
  return <div className={collapsed ? 'shell sidebar-collapsed' : 'shell'}>
    <header className="top">
      <div className="brand">
        <ActionIcon className="mobile-menu" variant="subtle" aria-label="Open navigation" aria-expanded={mobile && smallScreen}
          onClick={() => setMobile(true)}><Menu size={22} /></ActionIcon>
        <Link href="/" prefetch={false} aria-label="The Henya Vault squared" onClick={chooseSection}>
          <img src={brand('logo.svg')} alt="" /><span className="brand-wordmark">The Henya Vault<sup className="brand-exponent">2</sup></span>
        </Link>
      </div>
      <GlobalSearch key={onSearch ? searchQuery : route} initialQuery={onSearch ? searchQuery : ''} />
      <div className="header-actions">
        <OpenVodQueue />
        <Button component={Link} prefetch={false} href={username ? '/account' : '/account/login'}
          className="header-account" variant="light" radius="xl" aria-label={username ? `Account for ${username}` : 'Sign in'}
          title={username} leftSection={<UserRound size={17} aria-hidden="true" />}>
          <span className={username ? 'header-account-name' : 'header-sign-in-label'}>{username ?? 'Sign in'}</span>
        </Button>
      </div>
    </header>
    <aside className="sidebar">
      <div className="sidebar-scroll" id="vault-sidebar">
        <SidebarContents section={onSearch || onAdmin ? undefined : section} onNavigate={chooseSection}
          onThemeToggle={() => toggleColorScheme()} collapsed={collapsed} canManageAccounts={canManageAccounts} onRecorder={onRecorder} />
      </div>
      <ActionIcon className="sidebar-toggle" variant="default" radius="xl" size={30}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-controls="vault-sidebar" aria-expanded={!collapsed}
        onClick={() => setCollapsed(value => !value)}>
        {collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
      </ActionIcon>
    </aside>
    <Drawer opened={mobile && smallScreen} onClose={() => setMobile(false)} title="Navigation" size={264}>
      <div className="sidebar-drawer"><SidebarContents section={onSearch || onAdmin ? undefined : section}
        onNavigate={chooseSection} onThemeToggle={() => toggleColorScheme()} canManageAccounts={canManageAccounts} onRecorder={onRecorder} /></div>
    </Drawer>
    <main>
      {section === 'home' && <VaultHome streams={streams} models={models} songs={songs} releases={releases} picturePreviews={homePictures} progress={homeProgress} />}
      {onSearch && <SearchResults query={searchQuery} hits={searchHits ?? []} />}
      {onRecorder && <RecorderAdmin />}
      {onAccount && (detail === 'settings' && username ? <AccountSettings preferredSource={preferredSource} />
        : activity && username ? <AccountOverview username={username} activity={activity} streams={streams} models={models} songs={songs} pictures={pictures ?? []} />
        : <AccountForm key={detail} mode={detail === 'register' ? 'register' : 'login'} />)}
      {section === 'pictures' && pictures && <Pictures images={pictures} signedIn={Boolean(username)} canEdit={canManageAccounts} />}
      {section === 'headpat' && <Headpat />}
      {section === 'live' && <LivePage />}
      {section === 'stats' && <ArchiveStats streams={streams} />}
      {!onAccount && !onAdmin && !onSearch && section === 'streams' && (selectedStream ? <Watch key={JSON.stringify([selectedStream.number, initialRecording, initialTime, hasTimestamp])}
        stream={selectedStream} streams={streams} initialRecording={initialRecording} initialTime={resumeTime}
        fromProgress={Boolean(progress)} signedIn={Boolean(username)} useWatchSample={useWatchSample}
        queuePlayback={query.get('queue') === '1'} canEditVods={canManageAccounts} /> : <>
        <div className="catalog-page-heading"><h1>Streams</h1></div>
        {!narrowed && latestStream && <LatestVod stream={latestStream} />}
        <section className="catalog-section" aria-labelledby="streams-heading">
          <div className="catalog-section-heading"><div><h2 id="streams-heading">{narrowed ? 'Search results' : 'Browse streams'}</h2><p>{results.length} {results.length === 1 ? 'stream' : 'streams'}</p></div>
            <Group gap={8} justify="flex-end">
              <StreamFilters value={filters} onChange={value => { setFilters(value); setLimit(16); }} />
              <SegmentedControl aria-label="Stream sort order" value={order}
                onChange={value => { setOrder(value); setLimit(16); }} data={['Newest', 'Oldest']} />
            </Group>
          </div>
          <CategoryFilters {...categoryOptions} selected={categories}
            onClear={clearCategories} onToggle={toggleCategory} />
          <div className="media-grid">{results.slice(0, limit).map(item => <StreamCard key={item.number} stream={item} />)}</div>
          {results.length === 0 && <p className="empty">No streams match your search and filters.</p>}
          {results.length > limit && <div ref={moreStreams} className="stream-scroll-marker" aria-hidden="true" />}
        </section>
      </>)}
      {section === 'models' && (selectedModel
        ? <ModelDetail key={selectedModel.slug + (selectedModel.editor_revision ?? '')} model={selectedModel} streams={streams} signedIn={Boolean(username)} canEdit={canManageAccounts} />
        : <ModelGallery models={models} search={narrowed} canEdit={canManageAccounts} />)}
      {section === 'music' && (selectedRelease ? <>
        <Link href="/music" className="back" prefetch={false}><ChevronLeft size={17} /> All music</Link>
        <section className="hero music-release-hero" aria-label={selectedRelease.title}>
          <img className="hero-art" src={releaseThumbnail(selectedRelease.videoId)} alt="" />
          <div className="hero-content">
            <span className="hero-kicker">{selectedRelease.kind}</span>
            <h1>{selectedRelease.title}</h1>
            {selectedRelease.collaborators && <p>with {selectedRelease.collaborators}</p>}
            <Button component="a" href={'https://www.youtube.com/watch?v=' + selectedRelease.videoId}
              target="_blank" rel="noreferrer" rightSection={<ExternalLink size={15} />}>Watch on YouTube</Button>
          </div>
        </section>
      </> : selectedSong ?
        <KaraokePlayer key={JSON.stringify([route, initialTime])} song={selectedSong} mode={songMode}
          initialTime={initialTime} signedIn={Boolean(username)} /> : <>
        <div className="catalog-page-heading music-page-heading"><h1>Music</h1>{canManageAccounts && <MusicEditorButton />}</div>
        {!narrowed && featuredTrack && <section className="hero" aria-label="Featured track">
          {featuredTrack.image && <img className="hero-art" src={featuredTrack.image} alt="" />}
          <div className="hero-content">
            <span className="hero-kicker">Featured track</span>
            <h2>{featuredTrack.title}</h2>
            <p>{featuredTrack.kind}</p>
            <Button component={Link} prefetch={false} href={featuredTrack.href} size="md"
              target={featuredTrack.external ? '_blank' : undefined} rel={featuredTrack.external ? 'noreferrer' : undefined}
              leftSection={<Play size={16} fill="currentColor" />}>{featuredTrack.action}</Button>
          </div>
        </section>}
        <section className="catalog-section" aria-labelledby="music-heading">
          <div className="catalog-section-heading">
            <div><h2 id="music-heading">{narrowed ? 'Search results' : 'Browse music'}</h2>
              <p>{musicCount} {musicCount === 1 ? 'track' : 'tracks'}</p></div>
            <SegmentedControl aria-label="Music filter" value={musicFilter} onChange={setMusicFilter}
              data={['All', songsAndCovers, 'Karaoke']} />
          </div>
          {musicFilter !== 'Karaoke' && <section aria-labelledby="releases-heading">
            <div className="section-heading"><h3 id="releases-heading">{songsAndCovers}</h3></div>
            {matchingReleases.length ? <div className="media-grid">{matchingReleases.map(item => <div className="release-card" key={item.videoId}>
              <a className="media-card" href={'https://www.youtube.com/watch?v=' + item.videoId} target="_blank" rel="noreferrer">
                <div className="cover music-cover release-cover">
                  <img src={releaseThumbnail(item.videoId)} alt="" loading="lazy" />
                  <span className="cover-play" aria-hidden="true"><Play size={18} fill="currentColor" /></span>
                </div>
                <h3>{item.title}</h3>
                {item.collaborators && <p>with {item.collaborators}</p>}
                <p>{item.kind}<span>·</span>YouTube <ExternalLink size={12} aria-hidden="true" /></p>
              </a>
              <div className="release-card-share">
                <ShareAction href={releaseHref(item.videoId)} title={'Share ' + item.title} iconOnly />
              </div>
            </div>)}</div> : <p className="empty">No songs or covers match your search.</p>}
          </section>}
          {musicFilter !== songsAndCovers && <KaraokeGallery songs={matchingKaraoke} search={narrowed} />}
        </section>
      </>)}
    </main>
  </div>;
}
