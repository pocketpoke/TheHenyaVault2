import { liveSchedule } from '../../archive-live';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(await liveSchedule(), { headers: { 'Cache-Control': 'no-store' } });
}
