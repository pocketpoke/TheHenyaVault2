'use client';

import { Button, Checkbox, Modal, TextInput } from '@mantine/core';
import { Ellipsis, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

type Props = {
  recent: string[];
  available: string[];
  selected: string[];
  onClear: () => void;
  onToggle: (category: string) => void;
};

export default function CategoryFilters({ recent, available, selected, onClear, onToggle }: Props) {
  const [opened, setOpened] = useState(false);
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(0);
  const row = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = row.current;
    const sizer = measure.current;
    if (!container || !sizer) return;

    function fit() {
      if (!container || !sizer) return;
      const widths = Array.from(sizer.children, child => child.getBoundingClientRect().width);
      const gap = parseFloat(getComputedStyle(container).columnGap) || 0;
      let remaining = container.clientWidth - widths[0] - widths[1] - gap;
      let count = 0;
      for (const width of widths.slice(2)) {
        if (width + gap > remaining) break;
        remaining -= width + gap;
        count++;
      }
      setVisibleCount(count);
    }

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    observer.observe(sizer);
    return () => observer.disconnect();
  }, [recent]);

  const visible = recent.slice(0, visibleCount);
  const hiddenSelected = selected.filter(category => !visible.includes(category));
  const search = query.trim().toLocaleLowerCase();
  const matches = available.filter(category => category.toLocaleLowerCase().includes(search));

  return <>
    <div className="filters" ref={row} role="group" aria-label="Category filters">
      <Button size="compact-sm" radius="xl" variant={selected.length ? 'default' : 'filled'}
        aria-pressed={!selected.length} onClick={onClear}>All</Button>
      {visible.map(category => {
        const active = selected.includes(category);
        return <Button key={category} className="filter-category" size="compact-sm" radius="xl"
          variant={active ? 'filled' : 'default'} aria-pressed={active}
          onClick={() => onToggle(category)}>{category}</Button>;
      })}
      <Button className="filter-more" size="compact-sm" radius="xl"
        variant={hiddenSelected.length ? 'light' : 'default'}
        aria-label="Browse all categories" aria-haspopup="dialog" aria-expanded={opened}
        onClick={() => { setQuery(''); setOpened(true); }}><Ellipsis size={18} /></Button>
    </div>
    <div className="filter-measure-clip" aria-hidden="true" inert>
      <div ref={measure} className="filter-measure">
        <Button size="compact-sm" radius="xl">All</Button>
        <Button className="filter-more" size="compact-sm" radius="xl"><Ellipsis size={18} /></Button>
        {recent.map(category => <Button key={category} size="compact-sm" radius="xl">{category}</Button>)}
      </div>
    </div>
    {hiddenSelected.length > 0 && <div className="filter-hidden-selected" aria-label="Additional selected categories">
      {hiddenSelected.map(category => <Button key={category} size="compact-sm" radius="xl" variant="light"
        rightSection={<X size={12} />} aria-label={'Remove ' + category} onClick={() => onToggle(category)}>{category}</Button>)}
    </div>}
    <Modal opened={opened} onClose={() => setOpened(false)} title="Browse categories" centered size="lg">
      <TextInput autoComplete="off" data-autofocus value={query} onChange={event => setQuery(event.currentTarget.value)}
        aria-label="Search categories" placeholder="Search categories…" leftSection={<Search size={16} />} />
      <div className="category-options" role="group" aria-label="All stream categories">
        {matches.map(category => <Checkbox key={category} checked={selected.includes(category)}
          label={category} onChange={() => onToggle(category)} />)}
        {!matches.length && <p className="muted">No categories match your search.</p>}
      </div>
      <div className="category-actions">
        <Button variant="subtle" disabled={!selected.length} onClick={onClear}>Clear selection</Button>
        <Button onClick={() => setOpened(false)}>Done{selected.length ? ' (' + selected.length + ')' : ''}</Button>
      </div>
    </Modal>
  </>;
}
