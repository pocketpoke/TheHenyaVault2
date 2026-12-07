import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { asset, type Picture } from './catalog';
import { dataPaths } from './data-config';

export const pictureUploadLimit = 24 * 1024 * 1024;
const archiveName = /^md5_([a-f0-9]{32})\.(?:avif|gif|jpe?g|png|webp)$/i;

export class PictureEditError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export async function storePicture(bytes: Buffer, confirmAccess?: () => Promise<boolean>): Promise<Picture | null> {
  if (!bytes.length) throw new PictureEditError('Choose an image to upload.');
  if (bytes.length > pictureUploadLimit) throw new PictureEditError('Each picture must be 24 MB or smaller.', 413);
  const digest = createHash('md5').update(bytes).digest('hex');
  const root = dataPaths.picturesDir;
  await mkdir(root, { recursive: true });
  const entries = await readdir(root, { withFileTypes: true });
  if (entries.some(entry => entry.isFile() && archiveName.exec(entry.name)?.[1].toLowerCase() === digest)) return null;
  const image = sharp(bytes, { limitInputPixels: 40_000_000 });
  const metadata = await image.metadata().catch(() => null);
  const extension = metadata?.format === 'heif' && metadata.compression === 'av1' ? 'avif'
    : metadata?.format === 'jpeg' ? 'jpg' : metadata?.format;
  const { width, height } = metadata?.autoOrient ?? {};
  if (!extension || !['jpg', 'png', 'gif', 'webp', 'avif'].includes(extension) || !width || !height) {
    throw new PictureEditError('Choose a valid JPEG, PNG, GIF, WebP, or AVIF picture.');
  }
  await image.stats().catch(() => { throw new PictureEditError('The picture could not be decoded.'); });
  if (confirmAccess && !await confirmAccess()) throw new PictureEditError('Administrator access is required.', 403);
  const filename = `md5_${digest}.${extension}`;
  const temporary = path.join(root, '.' + randomUUID() + '.upload');
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    // Publish the complete file atomically without overwriting a concurrent upload.
    await link(temporary, path.join(root, filename));
    return { filename, url: asset('pictures', filename), width, height };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
    throw error;
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

export async function deletePicture(filename: unknown) {
  if (typeof filename !== 'string' || path.basename(filename) !== filename || /[/\\:]/.test(filename) ||
      !/\.(?:avif|gif|jpe?g|png|webp)$/i.test(filename)) throw new PictureEditError('Choose a picture from the archive.');
  const target = path.join(dataPaths.picturesDir, filename);
  try {
    if (!(await lstat(target)).isFile()) throw new PictureEditError('Picture not found.', 404);
    await unlink(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}
