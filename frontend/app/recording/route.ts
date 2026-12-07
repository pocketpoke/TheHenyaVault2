import { loadRecording } from '../catalog';
import { canViewVod } from '../vod-access';
import { recordingStreamNumber } from '../vod-edits';

export async function GET(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get('id') ?? '';
    if (!await canViewVod(recordingStreamNumber(id))) return new Response(null, { status: 404 });
    const record = await loadRecording(id);
    return record ? Response.json(record, { headers: { 'Cache-Control': 'no-store' } }) : new Response(null, { status: 404 });
  } catch {
    return new Response(null, { status: 404 });
  }
}
