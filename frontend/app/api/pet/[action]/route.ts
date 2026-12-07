import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { accountCookie, currentAccount } from '../../../accounts';
import { legacyGuestId } from '../legacy-guest';
import { dataPaths } from '../../../data-config';

const guestCookie = 'vault_headpat_guest';
const readActions = ['state', 'heartbeat', 'leaderboard', 'total'];
const writeActions = ['headpat', 'purchase', 'recovery-code', 'recover'];

function runEngine(input: object): Promise<{ status: number; payload: object; guest: string | null }> {
  const bundled = path.join(homedir(), '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'python', 'python.exe');
  const python = process.env.HEADPAT_PYTHON || (process.platform === 'win32'
    ? (existsSync(/* turbopackIgnore: true */ bundled) ? bundled : 'python') : 'python3');
  return new Promise((resolve, reject) => {
    const child = execFile(python, ['-B', path.join(process.cwd(), 'headpat', 'bridge.py')],
      { timeout: 15000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }, (error, stdout) => {
        if (error) reject(error);
        else {
          try { resolve(JSON.parse(stdout)); } catch (invalid) { reject(invalid); }
        }
      });
    child.stdin?.on('error', reject);
    child.stdin?.end(JSON.stringify(input));
  });
}

function response(payload: object, status = 200) {
  return NextResponse.json(payload, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function handle(request: NextRequest, action: string) {
  const read = request.method === 'GET';
  if (!(read ? readActions : writeActions).includes(action)) return response({ error: 'Unknown Headpat action.' }, 404);
  const host = request.headers.get('host');
  const origin = process.env.VAULT_ORIGIN || (host ? request.nextUrl.protocol + '//' + host : request.nextUrl.origin);
  if (!read && request.headers.get('origin') !== origin) return response({ error: 'Invalid request origin.' }, 403);
  let value: string | undefined;
  if (!read) {
    const data = await request.json().catch(() => null);
    if (action === 'purchase' || action === 'recover') {
      const input = action === 'purchase' ? data?.upgrade_id : data?.code;
      if (typeof input !== 'string' || !input.trim() || input.length > 100) return response({ error: 'Invalid Headpat request.' }, 400);
      value = input.trim();
    } else if (data && (typeof data !== 'object' || Object.keys(data).length)) {
      return response({ error: 'This action does not accept client-defined values.' }, 400);
    }
  }
  const guest = request.cookies.get(guestCookie)?.value;
  const viewer = currentAccount(request.cookies.get(accountCookie)?.value);
  const legacyGuest = guest ? undefined : legacyGuestId(
    request.cookies.get(process.env.VAULT_HEADPAT_LEGACY_COOKIE || 'session')?.value,
    process.env.VAULT_HEADPAT_LEGACY_SECRET,
  );
  try {
    const result = await runEngine({ action, guest, legacyGuest, userId: viewer?.id, value,
      db: dataPaths.headpatDb,
      accounts: dataPaths.accountsDb,
    });
    const reply = response(result.payload, result.status);
    if (result.guest !== null && result.guest !== (guest ?? '')) {
      reply.cookies.set(guestCookie, result.guest, { httpOnly: true, sameSite: 'lax', path: '/',
        secure: origin.startsWith('https:'), maxAge: result.guest ? 365 * 24 * 60 * 60 : 0 });
    }
    return reply;
  } catch (error) {
    console.error('Headpat engine failed', error instanceof Error ? error.message : 'Unknown error');
    return response({ error: 'Headpat is temporarily unavailable.' }, 503);
  }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  return handle(request, (await params).action);
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  return handle(request, (await params).action);
}
