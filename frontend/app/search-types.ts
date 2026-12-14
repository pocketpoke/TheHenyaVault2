export const searchKinds = ['Categories', 'VODs', 'Music', 'Models', 'Community Tags'] as const;
export type SearchHit = {
  kind: typeof searchKinds[number]; title: string; detail: string; href: string; image?: string | null;
  tag?: { labels: string[]; emojiIds: Record<string, string> };
  private?: boolean;
};

export function searchHref(query: string) {
  return '/search?' + new URLSearchParams({ q: query.trim() });
}
