import { NextRequest, NextResponse } from 'next/server';
import { findSearchHits } from '../../search-index';
import { vodAdministrator } from '../../vod-access';

export async function GET(request: NextRequest) {
  const hits = await findSearchHits(request.nextUrl.searchParams.get('q') ?? '', 3, Boolean(await vodAdministrator()));
  return NextResponse.json(hits, { headers: { 'Cache-Control': 'no-store' } });
}
