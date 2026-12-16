'use client';

import { ActionIcon, Button, Group, Menu, Modal, Stack, Text, Textarea } from '@mantine/core';
import { Check, Megaphone, Shield, Youtube } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

const themeOptions = [
  { value: 'auto', label: 'Follow the calendar' },
  { value: 'standard', label: 'Standard' },
  { value: 'christmas', label: 'Christmas' },
  { value: 'new-year', label: 'New Year' },
] as const;

export type ThemePreview = (typeof themeOptions)[number]['value'];

export function AdminTools({ notice, onUpdate, themePreview, onThemePreview }: {
  notice: string; onUpdate: (message: string) => void;
  themePreview: ThemePreview; onThemePreview: (theme: ThemePreview) => void;
}) {
  const [opened, setOpened] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(message: string) {
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/site-notice', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message }),
      });
      if (!response.ok) throw new Error('The notice could not be updated.');
      onUpdate((await response.json()).message);
      setOpened(false);
    } catch {
      setError('The notice could not be updated. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return <>
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <ActionIcon variant="default" radius="xl" size={36} aria-label="Admin tools" title="Admin tools">
          <Shield size={17} aria-hidden="true" />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>Admin tools</Menu.Label>
        <Menu.Item leftSection={<Megaphone size={16} />} onClick={() => {
          setDraft(notice);
          setError('');
          setOpened(true);
        }}>Site notice</Menu.Item>
        <Menu.Item component={Link} href="/admin/youtube" leftSection={<Youtube size={16} />}>YouTube sign-in</Menu.Item>
        <Menu.Divider />
        <Menu.Label>Theme preview · This browser</Menu.Label>
        {themeOptions.map(({ value, label }) => <Menu.Item key={value} role="menuitemradio"
          aria-checked={themePreview === value}
          rightSection={themePreview === value ? <Check size={15} aria-hidden="true" /> : undefined}
          onClick={() => onThemePreview(value)}>{label}</Menu.Item>)}
      </Menu.Dropdown>
    </Menu>
    <Modal opened={opened} onClose={() => { if (!saving) setOpened(false); }} title="Site notice">
      <form onSubmit={event => { event.preventDefault(); if (draft.trim() && !saving) void save(draft); }}>
        <Stack>
          <Textarea label="Message" value={draft} maxLength={500} autosize minRows={3} maxRows={7}
            disabled={saving} onChange={event => setDraft(event.currentTarget.value)} />
          {error && <Text role="alert" c="red" size="sm">{error}</Text>}
          <Group justify="space-between">
            <Button type="button" variant="default" disabled={!notice || saving} onClick={() => void save('')}>Clear notice</Button>
            <Button type="submit" disabled={!draft.trim()} loading={saving}>Publish notice</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  </>;
}
