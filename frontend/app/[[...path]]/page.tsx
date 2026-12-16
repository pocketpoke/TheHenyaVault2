import { cache } from 'react';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import { YouTubeBrowserAdmin } from '../youtube-browser-admin';
import Vault from '../vault';
import { loadModels, loadMusic, loadPicturePreviews, loadPictures, loadStreams, type Stream } from '../catalog';
import { findSearchHits } from '../search-index';
import { sampleMode } from '../sample-mode';
import { linkPreview, type VaultQuery } from '../link-previews';
import { loadReleases } from '../music-editor-store';
import { accountPageSizes, isAdministrator, loadAccountOverview, loadContinueWatching, loadWatchProgress } from '../accounts';
import { vaultViewer } from '../vault-viewer';
import { relatedStreams, summarizeStream } from '../stream-summary';
import { vodIsPrivate } from '../vod-edits';

export const dynamic = 'force-dynamic';
const streamsForViewer = cache((includePrivate = false) => loadStreams(undefined, includePrivate));
const modelsForPage = cache(loadModels);
const musicForPage = cache(loadMusic);
const emptyCatalog = { streams: [], models: [], songs: [], releases: [] };

function findStream(streams: Stream[], detail: string) {
  return streams.find(item => String(item.number) === detail || item.recordings.some(recording => recording.vodId === detail));
}

export async function generateMetadata({ params, searchParams }: {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<VaultQuery>;
}) {
  const [{ path = [] }, query] = await Promise.all([params, searchParams]);
  return linkPreview(path, query, async () => {
    if (path[0] === 'vods') return { ...emptyCatalog, streams: await streamsForViewer() };
    if (path[0] === 'models') return { ...emptyCatalog, models: await modelsForPage() };
    return { ...emptyCatalog, ...await musicForPage() };
  });
}

function accountLimit(value: string | string[] | undefined, minimum: number) {
  const size = Number(value);
  return typeof value === 'string' && Number.isSafeInteger(size) && size >= minimum && size <= 2147483647 ? size : minimum;
}

export default async function Home({ params, searchParams }: {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { path = [] } = await params;
  const [section, detail, mode] = path;
  if (path.length && !['vods', 'models', 'music', 'pictures', 'account', 'admin', 'headpat', 'search', 'live', 'stats'].includes(section)) notFound();
  if (section === 'account' && path.length === 2) {
    if (detail === 'admin') permanentRedirect('/admin');
    if (detail === 'recorder') permanentRedirect('/admin/recorder');
  }
  const viewer = await vaultViewer();
  const username = viewer?.username;
  const canManageAccounts = Boolean(viewer && isAdministrator(viewer.username));
  const viewerProps = { username, canManageAccounts };
  const preferredSource = viewer?.preferred_source === 'youtube' ? 'youtube' : 'twitch';
  if (section === 'stats') {
    if (detail) notFound();
    return <Vault streams={await streamsForViewer()} models={[]} songs={[]} {...viewerProps} />;
  }
  if (!section) {
    const [streams, models, music, homePictures] = await Promise.all([
      streamsForViewer(), modelsForPage(), musicForPage(), loadPicturePreviews(),
    ]);
    const homeProgress = viewer ? loadContinueWatching(viewer.id,
      streams.flatMap(stream => stream.recordings.map(recording => recording.vodId)), 4) : undefined;
    const recent = streams.slice(0, 4);
    const recentNumbers = new Set(recent.map(stream => stream.number));
    const resumeIds = new Set(homeProgress?.map(entry => entry.vod_id));
    const resumable = streams.filter(stream => !recentNumbers.has(stream.number) && stream.recordings.some(record => resumeIds.has(record.vodId)));
    return <Vault streams={[...recent, ...resumable]} models={models} {...music} {...viewerProps}
      homeStreamCount={streams.length} homePictures={homePictures} homeProgress={homeProgress} />;
  }
  if (section === 'search') {
    if (detail) notFound();
    const { q } = await searchParams;
    return <Vault streams={[]} models={[]} songs={[]} {...viewerProps}
      searchHits={await findSearchHits(typeof q === 'string' ? q : '', Infinity, canManageAccounts)} />;
  }
  if (section === 'headpat' || section === 'live') {
    if (detail) notFound();
    return <Vault streams={[]} models={[]} songs={[]} {...viewerProps} />;
  }
  if (section === 'admin') {
    if (path.length > 2 || (detail && !['recorder', 'youtube'].includes(detail))) notFound();
    if (!viewer) redirect('/account/login');
    if (!canManageAccounts) notFound();
    if (!detail) redirect('/admin/recorder');
    if (detail === 'youtube') return <YouTubeBrowserAdmin />;
    return <Vault streams={[]} models={[]} songs={[]} {...viewerProps} />;
  }
  if (section === 'account') {
    if (mode || (detail && !['login', 'register', 'settings'].includes(detail))) notFound();
    if (detail === 'settings') {
      if (!viewer) redirect('/account/login');
      return <Vault streams={[]} models={[]} songs={[]} {...viewerProps} preferredSource={preferredSource} />;
    }
    if (detail && viewer) redirect('/account');
    if (!detail && !viewer) redirect('/account/login');
    if (detail) return <Vault streams={[]} models={[]} songs={[]} />;
    const [streams, models, music] = await Promise.all([streamsForViewer(canManageAccounts), modelsForPage(), musicForPage()]);
    const query = await searchParams;
    const activity = loadAccountOverview(viewer.id, {
      progress: accountLimit(query.progress, accountPageSizes.progress), history: accountLimit(query.history, accountPageSizes.history),
    });
    const activeVods = new Set([...activity.progress, ...activity.history, ...activity.favoriteVods].map(row => row.vod_id));
    return <Vault streams={streams.filter(stream => stream.recordings.some(record => activeVods.has(record.vodId)))}
      models={models} {...music} {...viewerProps} activity={activity}
      pictures={await loadPictures(activity.favoritePictures.map(item => item.filename))} />;
  }
  if (section === 'pictures') {
    if (detail) notFound();
    const pictures = await loadPictures();
    return <Vault streams={[]} models={[]} songs={[]} pictureIndex={pictures.map(({ filename, width, height }) => [filename, width, height])} {...viewerProps} />;
  }
  if (section === 'music' && detail === 'releases' && mode && path.length === 3) {
    const releases = await loadReleases();
    if (!releases.some(release => release.videoId === mode)) notFound();
    return <Vault streams={[]} models={[]} songs={[]} releases={releases} {...viewerProps} />;
  }
  if (path.length > 3 || (mode && (section !== 'music' || !['video', 'audio'].includes(mode)))) notFound();

  if (section === 'vods') {
    const streams = await streamsForViewer(canManageAccounts);
    if (!detail) return <Vault streams={[]} streamListing={streams.map(summarizeStream)} models={[]} songs={[]} {...viewerProps} />;
    const stream = findStream(streams, detail);
    if (!stream || (!canManageAccounts && vodIsPrivate(stream.number))) notFound();
    const savedProgress = viewer ? loadWatchProgress(viewer.id, [...new Set(stream.recordings.map(recording => recording.vodId))]) : undefined;
    return <Vault streams={[stream, ...relatedStreams(streams, stream)]} models={[]} songs={[]} {...viewerProps}
      savedProgress={savedProgress} preferredSource={preferredSource} useWatchSample={sampleMode} />;
  }
  if (section === 'models') {
    const models = await modelsForPage(detail);
    if (!detail) return <Vault streams={[]} models={models} songs={[]} {...viewerProps} />;
    const model = models.find(item => item.slug === detail);
    if (!model) notFound();
    const debut = model.debut_vod?.split('-')[0];
    const streams = debut ? (await streamsForViewer(canManageAccounts)).filter(item => String(item.number) === debut) : [];
    return <Vault streams={streams} models={[model]} songs={[]} {...viewerProps} />;
  }
  const music = await musicForPage();
  if (detail && !music.songs.some(song => song.folder === detail || encodeURIComponent(song.folder) === detail) &&
    !(/^\d+$/.test(detail) && music.songs[Number(detail)])) notFound();
  return <Vault streams={[]} models={[]} {...music} {...viewerProps} />;
}
