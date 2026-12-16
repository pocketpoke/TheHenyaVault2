import type { Metadata } from 'next';
import { asset, loadPictures, type loadCatalog } from './catalog';
import { releaseHref, releaseThumbnail, songsAndCovers } from './music-releases';
import { karaokePreviewHref, karaokePreviewSize, karaokeVideoEmbedsEnabled } from './karaoke-preview';
import { vodIsPrivate } from './vod-edits';
import { preferredStreamThumbnail } from './stream-thumbnail';

type Catalog = Awaited<ReturnType<typeof loadCatalog>>;
export type VaultQuery = Record<string, string | string[] | undefined>;
const siteName = 'The Henya Vault²';
const defaultDescription = 'Everything Henya, all of the time, forever dayo.';
const sectionPreviews: Record<string, [string, string]> = {
  vods: ['Streams', 'Browse Henya’s archived streams, chat replays, and community tags.'],
  models: ['Models', 'Explore Henya’s models, outfits, expressions, and credits.'],
  music: ['Music', 'Watch Karaoke performances and discover Henya’s songs and covers.'],
  pictures: ['Pictures', 'Browse the Henya Vault picture gallery.'],
  live: ['24/7 Replay', 'Watch Henya’s archived streams on a continuous rotation.'],
  headpat: ['Headpat', 'Give Henya headpats and earn IQ.'],
  stats: ['Archive statistics', 'Explore the streams and categories in the Henya Vault archive.'],
  search: ['Search', 'Find streams, music, models, and community tags in the archive.'],
};

function summary(parts: (string | null | undefined)[]) {
  return parts.filter(Boolean).join(' · ');
}

function words(value: string, max: number) {
  const text = value.trim().replace(/\s+/g, ' ');
  const chars = [...text];
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : text;
}

export async function linkPreview(path: string[], query: VaultQuery, load: () => Promise<Catalog>): Promise<Metadata> {
  const [section, detail, mode] = path;
  if (section === 'account' || section === 'admin') return { robots: { index: false, follow: false } };
  const sectionPreview = Object.hasOwn(sectionPreviews, section) ? sectionPreviews[section] : null;
  let [title, description] = sectionPreview ?? [siteName, defaultDescription];
  let href = sectionPreview ? '/' + section : '/';
  let image = asset('branding', 'home-hero.png');
  let size: { width: number; height: number } | undefined;
  let video: string | undefined;
  const params = new URLSearchParams();
  if (section === 'pictures' && !detail && typeof query.picture === 'string' && query.picture.length <= 255) {
    const [picture] = await loadPictures([query.picture]);
    if (picture) {
      title = 'Henya picture';
      description = 'From the Henya Vault picture gallery.';
      params.set('picture', picture.filename);
      image = picture.url;
      size = { width: picture.width, height: picture.height };
    }
  } else if (detail && ['vods', 'models', 'music'].includes(section) && path.length <= 3) {
    const catalog = await load();
    if (section === 'vods' && !mode) {
      const stream = catalog.streams.find(item => String(item.number) === detail || item.recordings.some(record => record.vodId === detail));
      if (stream && !stream.private && !vodIsPrivate(stream.number)) {
        const recording = stream.recordings.find(item => item.id === query.recording)
          ?? stream.recordings.find(item => item.vodId === detail && item.platform.toLowerCase() === query.source)
          ?? stream.recordings.find(item => item.vodId === detail)
          ?? stream.recordings.find(item => item.platform.toLowerCase() === query.source);
        href = '/vods/' + stream.number;
        if (recording) params.set('recording', recording.id);
        title = recording?.title ?? stream.title;
        description = summary(['Stream ' + stream.number, stream.date, ...((recording?.categories ?? stream.categories).slice(0, 3))]);
        image = preferredStreamThumbnail(stream.recordings, recording) ?? asset('branding', 'vods-hero-dark.png');
      }
    } else if (section === 'models' && !mode) {
      const model = catalog.models.find(item => item.slug === detail);
      if (model) {
        href = '/models/' + encodeURIComponent(model.slug);
        title = model.editor_revision ? model.name : model.dir_name || model.name;
        description = summary([model.type, model.released && 'Debuted ' + model.released]) || 'Henya model showcase';
        if (model.image) image = asset('models', model.dir_name + '/' + model.image);
      }
    } else if (section === 'music') {
      const release = detail === 'releases' && catalog.releases.find(item => item.videoId === mode);
      const song = (mode === 'audio' || mode === 'video' || !mode)
        ? catalog.songs.find(item => item.folder === detail) ?? (/^\d+$/.test(detail) ? catalog.songs[Number(detail)] : undefined)
        : undefined;
      if (release) {
        href = releaseHref(release.videoId);
        title = release.title;
        description = summary([release.kind, release.collaborators && 'with ' + release.collaborators, songsAndCovers]);
        image = releaseThumbnail(release.videoId);
      } else if (song) {
        href = '/music/' + encodeURIComponent(song.folder) + '/' + (mode ?? (song.video ? 'video' : 'audio'));
        title = song.title;
        description = summary(['Karaoke', song.artist && 'Originally by ' + song.artist]);
        image = song.image ?? image;
        if (song.video && mode !== 'audio' && karaokeVideoEmbedsEnabled()) video = karaokePreviewHref(song.folder);
      }
    }
  }
  if ((href.startsWith('/vods/') || (href.startsWith('/music/') && !href.startsWith('/music/releases/'))) &&
      typeof query.t === 'string' && /^\d{1,9}$/.test(query.t)) params.set('t', query.t);
  if (params.size) href += '?' + params;
  title = words(title, 110);
  description = words(description, 180);
  const origin = process.env.VAULT_ORIGIN || 'http://127.0.0.1:3048';
  const images = [{ url: new URL(image, origin), alt: title, ...size }];
  const videoUrl = video ? new URL(video, origin) : undefined;
  return {
    title,
    description,
    openGraph: {
      type: videoUrl ? 'video.other' : 'website', siteName, title, description, url: new URL(href, origin), images,
      videos: videoUrl ? [{ url: videoUrl, secureUrl: videoUrl.protocol === 'https:' ? videoUrl : undefined,
        type: 'video/mp4', ...karaokePreviewSize }] : undefined,
    },
    twitter: { card: videoUrl ? 'player' : 'summary_large_image', title, description, images: videoUrl ? [] : images },
    other: videoUrl ? {
      'twitter:player:height': karaokePreviewSize.height,
      'twitter:player:width': karaokePreviewSize.width,
      'twitter:player:stream': videoUrl.href,
      'twitter:player:stream:content_type': 'video/mp4',
      'twitter:image': '0',
    } : undefined,
  };
}
