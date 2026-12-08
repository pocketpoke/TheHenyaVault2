import { cookies } from 'next/headers';
import { cache } from 'react';
import { accountCookie, currentAccount } from './accounts';

export const vaultViewer = cache(async () => currentAccount((await cookies()).get(accountCookie)?.value));
