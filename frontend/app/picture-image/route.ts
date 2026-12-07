import { GET as getAsset } from '../assets/route';

function respond(request: Request) {
  const url = new URL(request.url);
  const filename = url.searchParams.get('path') ?? '';
  if (!filename || /[/\\:]/.test(filename)) return new Response(null, { status: 404 });
  url.pathname = '/assets';
  url.search = new URLSearchParams({ kind: 'pictures', path: filename }).toString();
  return getAsset(new Request(url, { method: request.method }));
}

export const GET = respond;
export const HEAD = respond;
