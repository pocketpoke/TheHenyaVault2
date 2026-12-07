import { cachedBytes, EmoteUnavailable, fetchProviderBytes, imageType } from '../emote-cache';
import { archivedEmote, embeddedEmoteId, sevenTvEmoteId, twitchEmoteId } from '../twitch-replay';
import { youtubeEmoteSource } from '../youtube-replay';

const limit = 2 * 1024 * 1024;

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const provider = query.get('provider');
  const id = query.get('id') ?? '';
  let source: URL | undefined;
  const youtube = provider === 'youtube' && /^[a-f0-9]{64}$/.test(id);
  const embedded = provider === 'archive-twitch' || provider === 'archive-third-party' ? provider : null;

  if (provider === 'twitch' && twitchEmoteId.test(id)) {
    source = new URL('https://static-cdn.jtvnw.net/emoticons/v2/' + id + '/default/dark/2.0');
  } else if (provider === '7tv' && sevenTvEmoteId.test(id)) {
    source = new URL('https://cdn.7tv.app/emote/' + id + '/2x.webp');
  } else if (provider === 'discord' && /^\d{17,20}$/.test(id)) {
    source = new URL('https://cdn.discordapp.com/emojis/' + id + '.webp?size=48&animated=true');
  } else if (!youtube && (!embedded || !embeddedEmoteId.test(id))) {
    return new Response(null, { status: 404 });
  }

  try {
    const bytes = await cachedBytes('images/' + provider + '/' + id, async () => {
      const target = youtube ? await youtubeEmoteSource(id) : source;
      const data = embedded ? await archivedEmote(embedded, id) : target ? await fetchProviderBytes(target, limit) : null;
      if (!data) throw new EmoteUnavailable(404);
      if (!imageType(data)) throw new EmoteUnavailable(502);
      return data;
    });
    const type = imageType(bytes);
    if (!type) throw new EmoteUnavailable(502);
    return new Response(new Uint8Array(bytes), {
      headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (error) {
    const status = error instanceof EmoteUnavailable ? error.status : 502;
    return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}
