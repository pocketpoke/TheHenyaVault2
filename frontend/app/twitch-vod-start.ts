export class TwitchVodLookupError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export function twitchVideoId(value: string) {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || !['www.twitch.tv', 'twitch.tv', 'm.twitch.tv'].includes(url.hostname)
      || url.username || url.password || url.port) return null;
    return /^\/videos\/(\d{1,20})\/?$/.exec(url.pathname)?.[1] ?? null;
  } catch { return null; }
}

let cached: { value: string; expires: number } | undefined;
let pending: Promise<string> | undefined;

async function appToken(clientId: string, clientSecret: string) {
  if (cached && cached.expires > Date.now()) return cached.value;
  if (!pending) pending = (async () => {
    const response = await fetch('https://id.twitch.tv/oauth2/token', {
      method: 'POST', body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new TwitchVodLookupError('Twitch API authentication failed.', 502);
    const data = await response.json();
    if (typeof data.access_token !== 'string' || !data.access_token) {
      throw new TwitchVodLookupError('Twitch API authentication failed.', 502);
    }
    cached = { value: data.access_token, expires: Date.now() + Math.max(0, Number(data.expires_in) - 60) * 1000 };
    return cached.value;
  })().finally(() => { pending = undefined; });
  return pending;
}

export async function twitchVodStart(id: string) {
  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new TwitchVodLookupError('Twitch lookup requires server credentials.', 503);
  const url = 'https://api.twitch.tv/helix/videos?' + new URLSearchParams({ id });
  const lookup = async () => fetch(url, {
    headers: { Authorization: 'Bearer ' + await appToken(clientId, clientSecret), 'Client-Id': clientId },
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
  });
  let response = await lookup();
  if (response.status === 401) {
    cached = undefined;
    response = await lookup();
  }
  if (!response.ok) throw new TwitchVodLookupError('Twitch could not return the VOD start time.', 502);
  const data = await response.json();
  if (!Array.isArray(data.data)) throw new TwitchVodLookupError('Twitch returned an invalid VOD response.', 502);
  if (!data.data.length) throw new TwitchVodLookupError('This VOD is no longer available through Twitch.', 404);
  const startedAt = data.data[0]?.created_at;
  if (typeof startedAt !== 'string' || !Number.isFinite(Date.parse(startedAt))) {
    throw new TwitchVodLookupError('Twitch did not return a valid VOD start time.', 502);
  }
  return startedAt;
}
