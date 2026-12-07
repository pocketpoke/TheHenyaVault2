import type { NextRequest } from 'next/server';
import { administratorMutation, vodAdministrator } from '../../vod-access';
import { moveRecording, recorderOverview, retryRecorderChat, updateRecorderSettings } from '../../recorder-control';

const reply = (data: object, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET() {
  if (!await vodAdministrator()) return reply({ error: 'Administrator access is required.' }, 403);
  try { return reply(await recorderOverview()); }
  catch { return reply({ error: 'Recorder files could not be read.' }, 503); }
}

export async function POST(request: NextRequest) {
  if (!await administratorMutation(request)) return reply({ error: 'Administrator access is required.' }, 403);
  const data = await request.json().catch(() => null);
  try {
    if (data?.action === 'pause' && typeof data.paused === 'boolean') {
      await updateRecorderSettings({ paused: data.paused });
    } else if (data?.action === 'credentials') {
      const keys = ['client_id', 'client_secret', 'manual_browser_auth_token'];
      if (keys.some(key => typeof data[key] !== 'string' || data[key].length > 512) || !keys.some(key => data[key].trim())) {
        return reply({ error: 'Enter at least one Twitch credential.' }, 400);
      }
      await updateRecorderSettings(Object.fromEntries(keys.map(key => [key, data[key]])));
    } else if (data?.action === 'retry-chat' && typeof data.id === 'string' && data.id.length <= 160) {
      if (!await retryRecorderChat(data.id)) return reply({ error: 'This chat download is no longer retrying.' }, 409);
    } else if (['archive', 'restore'].includes(data?.action) && typeof data.id === 'string' && data.id.length <= 160) {
      if (!await moveRecording(data.id, data.action === 'archive')) {
        return reply({ error: 'This recording cannot be moved. Check its status and destination.' }, 409);
      }
    } else return reply({ error: 'Invalid recorder action.' }, 400);
    return reply({ ok: true });
  } catch (error) {
    return reply({ error: (error as NodeJS.ErrnoException).code === 'EXDEV'
      ? 'The live and archived recording folders must be on the same filesystem.'
      : 'The recorder change could not be saved.' }, 503);
  }
}
