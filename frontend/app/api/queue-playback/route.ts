import { isAdministrator, loadWatchProgress } from '../../accounts';
import { loadStreams } from '../../catalog';
import { sampleMode } from '../../sample-mode';
import { relatedStreams } from '../../stream-summary';
import { vodIsPrivate } from '../../vod-edits';
import { vaultViewer } from '../../vault-viewer';

export async function GET(request: Request) {
  const number = Number(new URL(request.url).searchParams.get('stream'));
  const headers = { 'Cache-Control': 'no-store' };
  const notFound = () => new Response(null, { status: 404, headers });
  if (!Number.isSafeInteger(number) || number < 1) return notFound();
  const viewer = await vaultViewer();
  const canEditVods = Boolean(viewer && isAdministrator(viewer.username));
  if (!canEditVods && vodIsPrivate(number)) return notFound();
  const streams = await loadStreams(undefined, canEditVods);
  const stream = streams.find(item => item.number === number);
  if (!stream?.recordings.length || (!canEditVods && vodIsPrivate(number))) return notFound();

  const records = stream.recordings.filter(item => item.vodId === stream.recordings[0].vodId);
  const progress = viewer ? loadWatchProgress(viewer.id, [...new Set(stream.recordings.map(item => item.vodId))]) : [];
  const preferred = viewer?.preferred_source === 'youtube' ? 'YouTube' : 'Twitch';
  const match = (item: (typeof records)[number], row: (typeof progress)[number]) =>
    item.vodId === row.vod_id && item.platform.toLowerCase() === row.source && item.youtubeIndex === row.yt_index;
  const record = progress.map(row => records.find(item => match(item, row))).find(Boolean)
    ?? records.find(item => item.platform === preferred) ?? records[0];
  const saved = progress.find(row => match(record, row));
  const initialTime = saved ? Math.max(0, saved.current_time - (sampleMode && number === 813 ? 600 : 0)) : 0;

  return Response.json({ stream, streams: relatedStreams(streams, stream), initialRecording: record.id,
    initialTime, fromProgress: Boolean(saved), signedIn: Boolean(viewer), useWatchSample: sampleMode, canEditVods }, { headers });
}
