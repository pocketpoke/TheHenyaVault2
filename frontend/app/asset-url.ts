export function asset(kind: string, file: string) {
  if (kind === 'pictures') return '/picture-image?' + new URLSearchParams({ path: file });
  return '/assets?' + new URLSearchParams({ kind, path: file });
}
