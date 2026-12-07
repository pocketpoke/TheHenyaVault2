import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { archive, loadRecordingSource } from '../../catalog';
import { readTwitchChat } from '../../twitch-replay';
import { readYoutubeChat } from '../../youtube-replay';
import { canViewVod } from '../../vod-access';
import { recordingStreamNumber } from '../../vod-edits';
import { mediaResponse } from '../../media-response';

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const recording = query.get('id') ?? '';
  const number = recordingStreamNumber(recording);
  const unavailable = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (!number || !await canViewVod(number)) return unavailable();
  const entry = await loadRecordingSource(recording);
  if (!entry?.source.chat) return unavailable();
  try {
    const [root, directory, target] = await Promise.all([
      realpath(archive), realpath(entry.directory), realpath(path.join(entry.directory, entry.source.chat)),
    ]);
    if (path.relative(root, directory).split(path.sep).join('/') !== recording.slice(0, recording.lastIndexOf('/'))
      || !target.startsWith(directory + path.sep)) return unavailable();
    const info = await stat(target);
    if (!info.isFile() || !info.size) return unavailable();
    if (query.get('download') === '1') {
      const response = await mediaResponse(request, { path: target, type: 'application/json' },
        `attachment; filename="henya-${number}-${entry.platform.toLowerCase()}-chat.json"`);
      response.headers.set('Cache-Control', 'no-store');
      return response;
    }
    const messages = await (entry.platform === 'Twitch' ? readTwitchChat(target) : readYoutubeChat(target));
    return Response.json(messages, { headers: { 'Cache-Control': 'no-store' } });
  } catch { return unavailable(); }
}
