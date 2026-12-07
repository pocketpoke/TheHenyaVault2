'use client';

import { ActionIcon, Badge, Button, Drawer, Group } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { ArrowDown, ArrowUp, Check, GripVertical, ListPlus, ListVideo, Play, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useContext, useState, type ReactNode } from 'react';

type QueueItem = { number: number; title: string; thumbnail: string | null };
const QueueContext = createContext<{
  items: QueueItem[];
  toggle: (item: QueueItem) => void;
  open: () => void;
} | null>(null);

export function useVodQueue() {
  const queue = useContext(QueueContext);
  if (!queue) throw new Error('The VOD queue provider is missing.');
  return queue;
}

export const queueHref = (number: number) => '/vods/' + number + '?queue=1';

export function VodQueueProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useLocalStorage<QueueItem[]>({ key: 'vault-vod-queue', defaultValue: [] });
  const [opened, setOpened] = useState(false);
  const [dragging, setDragging] = useState<number | null>(null);
  const router = useRouter();

  function toggle(item: QueueItem) {
    setItems(current => current.some(entry => entry.number === item.number)
      ? current.filter(entry => entry.number !== item.number)
      : [...current, { number: item.number, title: item.title, thumbnail: item.thumbnail }]);
  }

  function move(number: number, targetNumber: number) {
    setItems(current => {
      const from = current.findIndex(item => item.number === number);
      const to = current.findIndex(item => item.number === targetNumber);
      if (from < 0 || to < 0 || from === to) return current;
      const reordered = [...current];
      const [item] = reordered.splice(from, 1);
      reordered.splice(to, 0, item);
      return reordered;
    });
  }

  function play(number: number) {
    setOpened(false);
    router.push(queueHref(number));
  }

  return <QueueContext.Provider value={{ items, toggle, open: () => setOpened(true) }}>
    {children}
    <Drawer position="right" opened={opened} onClose={() => setOpened(false)} title="Playback queue" size="md">
      {items.length === 0 ? <p className="muted">Add VODs from the archive to start a queue.</p> : <>
        <Button fullWidth onClick={() => play(items[0].number)} leftSection={<Play size={16} />}>Play queue</Button>
        <ol className="vod-queue-list">
          {items.map((item, index) => <li key={item.number} className={dragging === item.number ? 'is-dragging' : undefined}
            onDragOver={event => { if (dragging !== null) event.preventDefault(); }}
            onDrop={event => {
              if (dragging === null) return;
              event.preventDefault();
              move(dragging, item.number);
              setDragging(null);
            }}>
            <span className="vod-queue-grip" draggable aria-hidden="true"
              onDragStart={event => {
                event.dataTransfer.setData('text/plain', String(item.number));
                event.dataTransfer.effectAllowed = 'move';
                setDragging(item.number);
              }} onDragEnd={() => setDragging(null)}><GripVertical size={16} /></span>
            <button type="button" className="vod-queue-item" onClick={() => play(item.number)} title={item.title}>
              {item.thumbnail && <img src={item.thumbnail} alt="" loading="lazy" />}
              <span>{item.title}</span>
            </button>
            <Group gap={2} wrap="nowrap">
              <ActionIcon variant="subtle" aria-label={`Move stream ${item.number} up`} disabled={index === 0}
                onClick={() => move(item.number, items[index - 1].number)}><ArrowUp size={15} /></ActionIcon>
              <ActionIcon variant="subtle" aria-label={`Move stream ${item.number} down`} disabled={index === items.length - 1}
                onClick={() => move(item.number, items[index + 1].number)}><ArrowDown size={15} /></ActionIcon>
              <ActionIcon variant="subtle" aria-label={`Remove stream ${item.number} from queue`}
                onClick={() => toggle(item)}><X size={16} /></ActionIcon>
            </Group>
          </li>)}
        </ol>
      </>}
    </Drawer>
  </QueueContext.Provider>;
}

export function OpenVodQueue() {
  const { items, open } = useVodQueue();
  const label = items.length ? `Playback queue (${items.length})` : 'Playback queue';
  return <Button variant="default" radius="xl" className="vod-queue-open" onClick={open} aria-label={label} title={label}>
    <ListVideo size={18} aria-hidden="true" />
    {items.length > 0 && <Badge size="xs" variant="light">{items.length}</Badge>}
  </Button>;
}

export function QueueToggle({ item, compact = false }: { item: QueueItem; compact?: boolean }) {
  const { items, toggle } = useVodQueue();
  const queued = items.some(entry => entry.number === item.number);
  const Icon = queued ? Check : ListPlus;
  const label = queued ? 'Remove from queue' : 'Add to queue';
  if (compact) return <ActionIcon type="button" className="vod-card-queue" variant={queued ? 'filled' : 'default'}
    radius="xl" size={30} aria-pressed={queued} aria-label={`${label}: ${item.title}`} title={label} onClick={() => toggle(item)}>
    <Icon size={16} aria-hidden="true" />
  </ActionIcon>;
  return <Button type="button" variant={queued ? 'light' : 'default'} size="compact-sm" radius="xl" aria-pressed={queued}
    leftSection={<Icon size={15} />} onClick={() => toggle(item)}>{queued ? 'Queued' : label}</Button>;
}

export function NextQueuedVod({ item }: { item: QueueItem }) {
  return <Button component={Link} href={queueHref(item.number)} prefetch={false} variant="light" size="compact-sm" radius="xl">
    Next in queue
  </Button>;
}
