import type { NextRequest } from 'next/server';
import { readSiteNotice, writeSiteNotice } from '../../site-notice-store';
import { administratorMutation } from '../../vod-access';

const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET() {
  return reply({ message: await readSiteNotice() });
}

export async function POST(request: NextRequest) {
  if (!await administratorMutation(request)) return reply({ error: 'Administrator access is required.' }, 403);
  const body = await request.json().catch(() => null);
  if (typeof body?.message !== 'string' || body.message.length > 500) {
    return reply({ error: 'Enter a notice of up to 500 characters.' }, 400);
  }
  const message = body.message.trim();
  await writeSiteNotice(message);
  return reply({ message });
}
