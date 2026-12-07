import { vodAdministrator } from '../../../vod-access';
import { TwitchVodLookupError, twitchVideoId, twitchVodStart } from '../../../twitch-vod-start';

const reply = (data: object, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: Request) {
  if (!await vodAdministrator()) return reply({ error: 'Administrator access is required.' }, 403);
  const id = twitchVideoId(new URL(request.url).searchParams.get('url')?.trim() ?? '');
  if (!id) return reply({ error: 'Enter a valid Twitch VOD link.' }, 400);
  try { return reply({ startedAt: await twitchVodStart(id) }); }
  catch (error) {
    if (error instanceof TwitchVodLookupError) return reply({ error: error.message }, error.status);
    return reply({ error: 'The Twitch lookup failed. Try again or enter the start time.' }, 502);
  }
}
