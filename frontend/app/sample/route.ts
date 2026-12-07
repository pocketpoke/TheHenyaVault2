import { mediaResponse } from '../media-response';
import { isSamplePlatform, sampleChat, sampleVideo } from '../sample-files';
import { readTwitchChat } from '../twitch-replay';
import { readYoutubeChat } from '../youtube-replay';
import { sampleMode } from '../sample-mode';
import { canViewVod } from '../vod-access';

async function respond(request: Request) {
  if (!sampleMode || !await canViewVod(813)) return new Response(null, { status: 404 });
  const query = new URL(request.url).searchParams;
  const platform = query.get('platform');
  if (!isSamplePlatform(platform)) return new Response(null, { status: 404 });
  const kind = query.get('kind');
  try {
    const download = query.get('download') === '1';
    if (kind === 'chat' && !download) {
      if (request.method === 'HEAD') return new Response(null, { headers: { 'Content-Type': 'application/json' } });
      return Response.json(await (platform === 'twitch' ? readTwitchChat() : readYoutubeChat()), { headers: { 'Cache-Control': 'no-store' } });
    }
    if (kind !== 'video' && kind !== 'chat') return new Response(null, { status: 404 });
    const file = kind === 'chat' ? sampleChat(platform) : sampleVideo(platform, query.get('excerpt') === 'tagged');
    const response = await mediaResponse(request, file, download ? 'attachment; filename="' + file.name + '"' : undefined);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    const status = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500;
    return new Response(null, { status });
  }
}

export const GET = respond;
export const HEAD = respond;
