import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import { accountCookie, currentAccount, isAdministrator } from './accounts';
import { vodIsPrivate } from './vod-edits';

export async function vodAdministrator() {
  const viewer = currentAccount((await cookies()).get(accountCookie)?.value);
  return viewer && isAdministrator(viewer.username) ? viewer : null;
}

export async function administratorMutation(request: NextRequest) {
  const host = request.headers.get('host');
  const origin = process.env.VAULT_ORIGIN || (host ? request.nextUrl.protocol + '//' + host : request.nextUrl.origin);
  const site = request.headers.get('sec-fetch-site');
  if (request.headers.get('origin') !== URL.parse(origin)?.origin || (site && site !== 'same-origin' && site !== 'none')) return null;
  return vodAdministrator();
}

export async function canViewVod(number: number) {
  return !vodIsPrivate(number) || Boolean(await vodAdministrator());
}
