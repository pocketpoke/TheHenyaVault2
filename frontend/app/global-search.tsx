'use client';

import { ActionIcon, Button, TextInput } from '@mantine/core';
import { Clapperboard, ExternalLink, Grid2X2, MessageSquare, Music2, Search, Tag, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import CommunityTagText from './community-tag-text';
import { searchHref, searchKinds, type SearchHit } from './search-types';

const icons = { Categories: Tag, VODs: Clapperboard, Music: Music2, Models: Grid2X2, 'Community Tags': MessageSquare };

function HitContent({ hit }: { hit: SearchHit }) {
  const Icon = icons[hit.kind];
  return <>
    <span className="search-hit-art">{hit.image
      ? <img src={hit.image} alt="" loading="lazy" /> : <Icon size={18} aria-hidden="true" />}</span>
    <span className="search-hit-copy"><strong>{hit.tag ? <CommunityTagText {...hit.tag} /> : hit.title}</strong><small>{hit.private ? 'Private · ' : ''}{hit.detail}</small></span>
    {hit.href.startsWith('https:') && <ExternalLink size={15} aria-hidden="true" />}
  </>;
}

function HitLink({ hit, id, selected, onChoose }: {
  hit: SearchHit; id?: string; selected?: boolean; onChoose?: () => void;
}) {
  const external = hit.href.startsWith('https:');
  return <Link href={hit.href} prefetch={false} id={id} className={hit.private ? 'search-hit private-vod-hit' : 'search-hit'}
    role={id ? 'option' : undefined} aria-selected={id ? Boolean(selected) : undefined}
    target={external ? '_blank' : undefined} rel={external ? 'noreferrer' : undefined} onClick={onChoose}>
    <HitContent hit={hit} />
  </Link>;
}

export function GlobalSearch({ initialQuery }: { initialQuery: string }) {
  const router = useRouter();
  const listId = useId();
  const [query, setQuery] = useState(initialQuery);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [suggestions, setSuggestions] = useState<{ query: string; hits: SearchHit[]; failed?: boolean }>();
  const trimmed = query.trim();
  const shown = open && Boolean(trimmed);
  const current = suggestions?.query === trimmed ? suggestions : undefined;
  const hits = current?.hits ?? [];
  useEffect(() => {
    if (!shown) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/search?' + new URLSearchParams({ q: trimmed }), { signal: controller.signal });
        if (!response.ok) throw new Error('Search unavailable');
        const hits: SearchHit[] = await response.json();
        if (!controller.signal.aborted) setSuggestions({ query: trimmed, hits });
      } catch {
        if (!controller.signal.aborted) setSuggestions({ query: trimmed, hits: [], failed: true });
      }
    }, 150);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [shown, trimmed]);

  function close() {
    setOpen(false);
    setActive(-1);
  }

  return <form className="search" role="search" action="/search"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}
    onSubmit={event => {
      event.preventDefault();
      if (!trimmed) return;
      const selected = shown ? hits[active] : undefined;
      close();
      if (selected?.href.startsWith('https:')) window.open(selected.href, '_blank', 'noopener,noreferrer');
      else router.push(selected?.href ?? searchHref(trimmed));
    }}>
    <TextInput name="q" value={query} maxLength={160} autoComplete="off" aria-label="Search the vault"
      placeholder="Search the vault…" role="combobox" aria-autocomplete="list" aria-expanded={shown}
      aria-controls={shown ? listId : undefined}
      aria-activedescendant={shown && hits[active] ? `${listId}-${active}` : undefined}
      leftSection={<Search size={16} />} rightSection={query ? <ActionIcon type="button" variant="subtle" aria-label="Clear search"
        onClick={() => { setQuery(''); close(); }}><X size={14} /></ActionIcon> : null}
      onFocus={() => setOpen(true)}
      onChange={event => { setQuery(event.currentTarget.value); setActive(-1); setOpen(true); }}
      onKeyDown={event => {
        if (event.key === 'Escape') close();
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        if (!hits.length) return;
        event.preventDefault();
        setOpen(true);
        const next = event.key === 'ArrowDown' ? (active + 1) % hits.length : (active <= 0 ? hits.length - 1 : active - 1);
        setActive(next);
        document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' });
      }} />
    {shown && <div className="search-popover">
      <div id={listId} role="listbox" aria-label="Search suggestions" className="search-suggestions">
        {searchKinds.map(kind => {
          const group = hits.map((hit, index) => ({ hit, index })).filter(({ hit }) => hit.kind === kind);
          return group.length > 0 && <div key={kind} role="group" aria-label={kind}>
            <div className="search-group-label" aria-hidden="true">{kind}</div>
            {group.map(({ hit, index }) => <HitLink key={index} hit={hit} id={`${listId}-${index}`}
              selected={index === active} onChoose={close} />)}
          </div>;
        })}
      </div>
      {!hits.length && <p className="search-feedback" role="status">{!current ? 'Searching…'
        : current.failed ? 'Suggestions are unavailable.' : 'No matching suggestions.'}</p>}
      <Link className="search-all" href={searchHref(trimmed)} prefetch={false} onClick={close}>
        <Search size={16} aria-hidden="true" /> See all results
      </Link>
    </div>}
  </form>;
}

function ResultGroup({ kind, hits }: { kind: typeof searchKinds[number]; hits: SearchHit[] }) {
  const [visible, setVisible] = useState(12);
  return <section className="search-result-group">
    <h2>{kind} <small>{hits.length.toLocaleString()}</small></h2>
    <div className="search-result-list">
      {hits.slice(0, visible).map((hit, index) => <HitLink key={index} hit={hit} />)}
    </div>
    {visible < hits.length && <Button variant="default" onClick={() => setVisible(value => value + 24)}>Load more {kind}</Button>}
  </section>;
}

export function SearchResults({ query, hits }: { query: string; hits: SearchHit[] }) {
  return <div className="search-page">
    <div className="catalog-page-heading"><h1>Search results</h1>
      {query.trim() && <p className="muted">{hits.length.toLocaleString()} {hits.length === 1 ? 'result' : 'results'} for “{query.trim()}”</p>}
    </div>
    {searchKinds.map(kind => {
      const group = hits.filter(hit => hit.kind === kind);
      return group.length > 0 && <ResultGroup key={query + ':' + kind} kind={kind} hits={group} />;
    })}
    {!hits.length && <p className="empty">{query.trim() ? 'No matches found.' : 'Enter a search term to browse the vault.'}</p>}
  </div>;
}
