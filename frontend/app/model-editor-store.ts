import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { ModelCatalog } from './catalog';
import { dataPaths } from './data-config';

export const modelCatalogFile = path.join(dataPaths.assetsDir, 'model-catalog.json');
export const modelSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export class ModelEditError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export async function modelCatalogRevision() {
  const info = await stat(modelCatalogFile).catch(() => null);
  return info ? `${info.ino}:${info.mtimeMs}:${info.size}` : '';
}

function field(value: unknown, max: number, label: string, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new ModelEditError(`Check the ${label} field.`);
  }
  return value.trim();
}

function rows(value: unknown, label: string): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > 100 || value.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new ModelEditError(`Check the ${label} entries (up to 100).`);
  }
  return value;
}

async function artwork(file: FormDataEntryValue | null) {
  if (file === null) return null;
  if (typeof file === 'string' || !file.size || file.size > 8 * 1024 * 1024) {
    throw new ModelEditError('Each artwork upload must be an image up to 8 MB.');
  }
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 25_000_000 });
    if (!['png', 'jpeg', 'webp', 'gif', 'heif'].includes((await image.metadata()).format ?? '')) throw new Error();
    return await image.rotate().webp({ lossless: true }).toBuffer();
  } catch {
    throw new ModelEditError('Use a valid PNG, JPEG, WebP, GIF, or AVIF image.');
  }
}

export async function saveModel(form: FormData, confirmAccess?: () => Promise<boolean>) {
  let input;
  try { input = JSON.parse(String(form.get('model'))); }
  catch { throw new ModelEditError('The model form could not be read.'); }
  if (!input || typeof input !== 'object') throw new ModelEditError('The model form could not be read.');
  const slug = field(input.slug, 80, 'URL slug', true);
  if (!modelSlugPattern.test(slug)) throw new ModelEditError('Use lowercase letters, numbers, and hyphens for the URL slug.');
  const name = field(input.name, 200, 'name', true);
  const released = field(input.released, 80, 'release date');
  const type = field(input.type, 60, 'model type');
  const debut = field(input.debut_vod, 80, 'debut VOD');
  if (debut && !/^\d+(?:-\d+)*$/.test(debut)) throw new ModelEditError('Enter a numeric stream ID for the debut VOD.');
  const model_slug = slug;
  const credits = rows(input.credits, 'credit').map(row => {
    const url = field(row.url, 1000, 'credit URL');
    if (url && !['https:', 'http:'].includes(URL.parse(url)?.protocol ?? '')) throw new ModelEditError('Credit links must use HTTP or HTTPS.');
    return { model_slug, role: field(row.role, 100, 'credit role', true), name: field(row.name, 200, 'credit name', true), url: url || null };
  });
  const changes = (value: unknown) => rows(value, 'history').map(row => ({
    model_slug, date: field(row.date, 80, 'history date', true), description: field(row.description, 8000, 'history description', true),
  }));
  const updates = changes(input.updates);
  const history = changes(input.history);
  const toggles = rows(input.toggles, 'showcase').map(row => ({
    model_slug, category: field(row.category, 100, 'showcase category', true),
    filename: field(row.filename, 255, 'showcase filename'),
    label: field(row.label, 200, 'showcase label'),
  }));
  const baseImage = await artwork(form.get('artwork'));
  const toggleImages = [];
  for (let i = 0; i < toggles.length; i++) toggleImages.push(await artwork(form.get('toggle-' + i)));
  if (confirmAccess && !await confirmAccess()) throw new ModelEditError('Administrator access is required.', 403);

  await mkdir(dataPaths.assetsDir, { recursive: true });
  const lockPath = modelCatalogFile + '.lock';
  const lock = await open(lockPath, 'wx').catch(error => {
    if (error.code === 'EEXIST') throw new ModelEditError('Another model save is in progress. Try again.', 409);
    throw error;
  });
  const written: string[] = [];
  const temporary = modelCatalogFile + '.' + randomUUID() + '.tmp';
  try {
    const catalog: ModelCatalog = await readFile(modelCatalogFile, 'utf8').then(JSON.parse).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return { models: [], model_credits: [], model_toggles: [], model_updates: [], model_history: [] };
    });
    const existing = catalog.models.find(model => model.slug === slug);
    if (input.create === true ? Boolean(existing) : !existing || existing.hidden ||
        (existing.editor_revision ?? '') !== input.revision) {
      throw new ModelEditError(input.create === true ? 'That model URL is already in use.' : 'This model changed. Reopen the editor and try again.', 409);
    }
    const directory = existing?.dir_name ?? slug;
    if (path.basename(directory) !== directory || directory === '.' || directory === '..' ||
        (!existing && catalog.models.some(model => model.dir_name.toLowerCase() === directory.toLowerCase()))) {
      throw new ModelEditError('That model folder is already in use or is invalid.', 409);
    }
    const owned = catalog.model_toggles.filter(row => row.model_slug === slug);
    for (let i = 0; i < toggles.length; i++) {
      if (!toggleImages[i] && !owned.some(row => row.filename === toggles[i].filename)) {
        throw new ModelEditError('Choose artwork for each new showcase entry.');
      }
    }
    let image = existing?.image ?? '';
    if (baseImage || toggleImages.some(Boolean)) {
      const folder = path.join(dataPaths.modelsDir, directory);
      await mkdir(folder, { recursive: true });
      const [root, target] = await Promise.all([realpath(dataPaths.modelsDir), realpath(folder)]);
      if (path.relative(root, target) !== directory) throw new ModelEditError('The model artwork folder is invalid.');
      const store = async (data: Buffer) => {
        const filename = randomUUID() + '.webp';
        const file = path.join(target, filename);
        await writeFile(file, data, { flag: 'wx' });
        written.push(file);
        return filename;
      };
      if (baseImage) image = await store(baseImage);
      for (let i = 0; i < toggles.length; i++) {
        const upload = toggleImages[i];
        if (upload) toggles[i].filename = await store(upload);
      }
    }
    const model = { ...existing, slug, dir_name: directory, name, released, type, image,
      debut_vod: debut || null, hidden: 0, editor_revision: randomUUID() };
    catalog.models = existing ? catalog.models.map(row => row.slug === slug ? model : row) : [...catalog.models, model];
    const replace = <T extends { model_slug: string }>(before: T[], after: T[]) =>
      [...before.filter(row => row.model_slug !== slug), ...after];
    catalog.model_credits = replace(catalog.model_credits, credits);
    catalog.model_toggles = replace(catalog.model_toggles, toggles);
    catalog.model_updates = replace(catalog.model_updates, updates);
    catalog.model_history = replace(catalog.model_history, history);
    await writeFile(temporary, JSON.stringify(catalog, null, 2) + '\n', { flag: 'wx' });
    await rename(temporary, modelCatalogFile);
    return slug;
  } catch (error) {
    await Promise.all(written.map(file => unlink(file).catch(() => {})));
    throw error;
  } finally {
    await unlink(temporary).catch(() => {});
    await lock.close();
    await unlink(lockPath);
  }
}
