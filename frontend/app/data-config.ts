import { readFileSync } from 'node:fs';
import path from 'node:path';

const configFile = path.resolve(/* turbopackIgnore: true */ process.env.VAULT_DATA_CONFIG || 'vault-data.json');
const keys = [
  'archiveDir', 'assetsDir', 'brandingDir', 'modelsDir', 'picturesDir', 'karaokeDir',
  'sampleDir', 'accountsDb', 'headpatDb', 'emoteCacheDir', 'recorderStateDir', 'liveRecordingsDir', 'archivedRecordingsDir',
] as const;
type Key = typeof keys[number];

function loadConfig(): Partial<Record<Key, string>> & { administrators?: string[] } {
  let source: string;
  try {
    source = readFileSync(/* turbopackIgnore: true */ configFile, 'utf8');
  } catch (error) {
    if (!process.env.VAULT_DATA_CONFIG && (error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  const parsed: unknown = JSON.parse(source.replace(/^\uFEFF/, ''));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${configFile} must contain a JSON object.`);
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (key === 'administrators') {
      if (!Array.isArray(value) || value.some(name => typeof name !== 'string' || !name.trim() || name !== name.trim())) {
        throw new Error(`The administrators setting in ${configFile} must be an array of usernames.`);
      }
      continue;
    }
    if (!keys.some(known => known === key) || typeof value !== 'string' || !value.trim()) {
      throw new Error(`Invalid data path setting "${key}" in ${configFile}.`);
    }
  }
  return parsed;
}

const config = loadConfig();
export const administratorNames = config.administrators ?? [];
function location(key: Key, fallback: string, env?: string) {
  const override = env && process.env[env];
  if (override) return path.resolve(/* turbopackIgnore: true */ override);
  const configured = config[key];
  return configured ? path.resolve(/* turbopackIgnore: true */ path.dirname(configFile), configured)
    : path.resolve(/* turbopackIgnore: true */ fallback);
}

const assetsDir = location('assetsDir', '../snapshots', 'VAULT_ASSETS_DIR');
const archiveDir = location('archiveDir', '../ghost-filesystem', 'VAULT_ARCHIVE_DIR');
export const dataPaths = {
  archiveDir,
  assetsDir,
  brandingDir: location('brandingDir', path.join(assetsDir, 'branding')),
  modelsDir: location('modelsDir', path.join(assetsDir, 'models')),
  picturesDir: location('picturesDir', path.join(assetsDir, 'pictures')),
  karaokeDir: location('karaokeDir', path.join(assetsDir, 'Karaoke')),
  sampleDir: location('sampleDir', path.join(assetsDir, 'watch-sample-813')),
  accountsDb: location('accountsDb', '.account-data/accounts.db', 'VAULT_ACCOUNTS_DB'),
  headpatDb: location('headpatDb', '.headpat-data/headpat.db', 'VAULT_HEADPAT_DB'),
  emoteCacheDir: location('emoteCacheDir', '.emote-cache', 'VAULT_EMOTE_CACHE_DIR'),
  recorderStateDir: location('recorderStateDir', '.recorder-data', 'VAULT_RECORDER_STATE_DIR'),
  liveRecordingsDir: location('liveRecordingsDir', path.join(archiveDir, 'Live Recordings'), 'VAULT_LIVE_RECORDINGS_DIR'),
  archivedRecordingsDir: location('archivedRecordingsDir', path.join(archiveDir, 'Archived Live Recordings'), 'VAULT_ARCHIVED_RECORDINGS_DIR'),
};
