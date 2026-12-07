import { archiveLiveVideo } from '../../../archive-live';
import { mediaResponse } from '../../../media-response';
import { canViewVod } from '../../../vod-access';
import { recordingStreamNumber } from '../../../vod-edits';
import path from 'node:path';

async function respond(request: Request) {
  const query = new URL(request.url).searchParams;
  const recording = query.get('recording') ?? '';
  if (!await canViewVod(recordingStreamNumber(recording))) return new Response(null, { status: 404 });
  const video = await archiveLiveVideo(recording, query.get('download') === '1');
  if (!video) return new Response(null, { status: 404 });
  const extension = path.extname(video.path);
  const disposition = query.get('download') === '1'
    ? `attachment; filename="henya-${recordingStreamNumber(recording)}${extension}"` : undefined;
  const response = await mediaResponse(request, video, disposition);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export const GET = respond;
export const HEAD = respond;
