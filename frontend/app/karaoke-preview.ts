export const karaokePreviewSize = { width: 640, height: 360 };

export function karaokeVideoEmbedsEnabled() {
  const setting = process.env.VAULT_KARAOKE_VIDEO_EMBEDS;
  if (setting !== undefined) return setting === '1';
  return process.env.NODE_ENV === 'development' || Boolean(process.env.VAULT_ORIGIN?.startsWith('https://'));
}

export function karaokePreviewHref(folder: string) {
  return '/karaoke-preview/' + encodeURIComponent(folder) + '.mp4?profile=full&delivery=2';
}
