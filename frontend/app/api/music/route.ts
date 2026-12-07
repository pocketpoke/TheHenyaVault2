import type { NextRequest } from 'next/server';
import { MusicEditError, musicEditorCatalog, saveMusicEntry } from '../../music-editor-store';
import { administratorMutation, vodAdministrator } from '../../vod-access';

const reply = (data: object, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const denied = () => reply({ error: 'Administrator access is required.' }, 403);

export async function GET() {
  if (!await vodAdministrator()) return denied();
  try { return reply(await musicEditorCatalog()); }
  catch { return reply({ error: 'The music catalog could not be loaded.' }, 500); }
}

export async function POST(request: NextRequest) {
  const actor = await administratorMutation(request);
  if (!actor) return denied();
  const confirmAccess = async () => (await administratorMutation(request))?.id === actor.id;
  try {
    if (request.headers.get('content-type') === 'video/mp4') {
      const details = request.headers.get('x-karaoke-details');
      if (!details || !request.body) throw new MusicEditError('Choose an MP4 video and enter its details.');
      if (Number(request.headers.get('content-length')) > 2 * 1024 ** 3) throw new MusicEditError('Upload an MP4 up to 2 GB.', 413);
      let input;
      try { input = JSON.parse(decodeURIComponent(details)); }
      catch { throw new MusicEditError('The Karaoke upload details could not be read.'); }
      await saveMusicEntry(input, { body: request.body, signal: request.signal }, confirmAccess);
    } else {
      await saveMusicEntry(await request.json().catch(() => null), undefined, confirmAccess);
    }
    return reply({ ok: true });
  } catch (error) {
    if (error instanceof MusicEditError) return reply({ error: error.message }, error.status);
    return reply({ error: 'The music entry could not be saved.' }, 500);
  }
}
