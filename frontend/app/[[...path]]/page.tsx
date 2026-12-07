import { cookies } from 'next/headers';
import { cache } from 'react';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import Vault from '../vault';
import { loadCatalog, loadPicturePreviews, loadPictures, loadStreams } from '../catalog';
import { findSearchHits } from '../search-index';
import { sampleMode } from '../sample-mode';
import { linkPreview, type VaultQuery } from '../link-previews';
import { loadReleases } from '../music-editor-store';
import { accountCookie, accountPageSizes, currentAccount, isAdministrator, loadAccountOverview, loadContinueWatching, loadWatchProgress } from '../accounts';

export const dynamic = 'force-dynamic';
const publicCatalog = cache(() => loadCatalog());

export async function generateMetadata({ params, searchParams }: {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<VaultQuery>;
}) {
  const [{ path = [] }, query] = await Promise.all([params, searchParams]);
  return linkPreview(path, query, publicCatalog);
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
  const viewer = currentAccount((await cookies()).get(accountCookie)?.value);
  const username = viewer?.username;
  const canManageAccounts = Boolean(viewer && isAdministrator(viewer.username));
  const viewerProps = { username, canManageAccounts };
  const preferredSource = viewer?.preferred_source === 'youtube' ? 'youtube' : 'twitch';
  if (section === 'stats') {
    if (detail) notFound();
    return <Vault streams={await loadStreams()} models={[]} songs={[]} {...viewerProps} />;
  }
  if (!section) {
    const [catalog, homePictures] = await Promise.all([publicCatalog(), loadPicturePreviews()]);
    const homeProgress = viewer ? loadContinueWatching(viewer.id,
      catalog.streams.flatMap(stream => stream.recordings.map(recording => recording.vodId)), 4) : undefined;
    return <Vault {...catalog} {...viewerProps} homePictures={homePictures} homeProgress={homeProgress} />;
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
    if (path.length > 2 || (detail && detail !== 'recorder')) notFound();
    if (!viewer) redirect('/account/login');
    if (!canManageAccounts) notFound();
    if (!detail) redirect('/admin/recorder');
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
    const catalog = await loadCatalog(undefined, canManageAccounts);
    const query = await searchParams;
    const activity = loadAccountOverview(viewer.id, {
      progress: accountLimit(query.progress, accountPageSizes.progress), history: accountLimit(query.history, accountPageSizes.history),
    });
    return <Vault {...catalog} {...viewerProps} activity={activity}
      pictures={await loadPictures(activity.favoritePictures.map(item => item.filename))} />;
  }
  if (section === 'pictures') {
    if (detail) notFound();
    return <Vault streams={[]} models={[]} songs={[]} pictures={await loadPictures()} {...viewerProps} />;
  }
  if (section === 'music' && detail === 'releases' && mode && path.length === 3) {
    const releases = await loadReleases();
    if (!releases.some(release => release.videoId === mode)) notFound();
    return <Vault streams={[]} models={[]} songs={[]} releases={releases} {...viewerProps} />;
  }
  if (path.length > 3 || (mode && (section !== 'music' || !['video', 'audio'].includes(mode)))) notFound();

  const catalog = await (canManageAccounts ? loadCatalog(undefined, true) : publicCatalog());
  if (detail) {
    const exists = section === 'vods' ? catalog.streams.some(stream =>
      String(stream.number) === detail || stream.recordings.some(recording => recording.vodId === detail))
      : section === 'models' ? catalog.models.some(model => model.slug === detail)
      : catalog.songs.some(song => song.folder === detail || encodeURIComponent(song.folder) === detail) ||
        (/^\d+$/.test(detail) && Boolean(catalog.songs[Number(detail)]));
    if (!exists) notFound();
  }
  const stream = viewer && section === 'vods' && detail ? catalog.streams.find(item =>
    String(item.number) === detail || item.recordings.some(recording => recording.vodId === detail)) : null;
  const savedProgress = stream ? loadWatchProgress(viewer.id, [...new Set(stream.recordings.map(item => item.vodId))]) : undefined;
  return <Vault {...catalog} {...viewerProps} savedProgress={savedProgress} preferredSource={preferredSource} useWatchSample={sampleMode} />;
}
