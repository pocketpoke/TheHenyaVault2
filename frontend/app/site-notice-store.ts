import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dataPaths } from './data-config';

const directory = path.dirname(dataPaths.accountsDb);
const filename = path.join(directory, 'site-notice.json');

export async function readSiteNotice(): Promise<string> {
  try {
    const { message } = JSON.parse(await readFile(filename, 'utf8'));
    return typeof message === 'string' ? message : '';
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

export async function writeSiteNotice(message: string) {
  await mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `.notice-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify({ message }), { flag: 'wx' });
    await rename(temporary, filename);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}
