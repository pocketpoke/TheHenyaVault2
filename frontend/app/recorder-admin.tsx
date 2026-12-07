'use client';

import { Alert, Badge, Button, Group, PasswordInput, Table, Tabs, TextInput } from '@mantine/core';
import { Radio } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { recorderOverview } from './recorder-control';

type Overview = Awaited<ReturnType<typeof recorderOverview>>;
const time = (value: string | number) => value ? new Date(value).toLocaleString() : '—';
const size = (bytes: number) => bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(2) + ' GB' : (bytes / 1024 ** 2).toFixed(1) + ' MB';
const chatBadges = {
  waiting: { label: 'Waiting', color: 'gray' },
  downloading: { label: 'Downloading', color: 'blue' },
  retrying: { label: 'Retrying', color: 'orange' },
  done: { label: 'Done', color: 'green' },
};

export function RecorderAdmin() {
  const [overview, setOverview] = useState<Overview>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [browserToken, setBrowserToken] = useState('');

  async function refresh(signal?: AbortSignal) {
    try {
      const response = await fetch('/api/recorder', { cache: 'no-store', signal });
      if (!response.ok) throw new Error((await response.json()).error);
      const data = await response.json();
      if (!signal?.aborted) setOverview(data);
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : 'Recorder status unavailable.');
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    const timer = setInterval(() => { if (!document.hidden) void refresh(controller.signal); }, 10_000);
    return () => { clearInterval(timer); controller.abort(); };
  }, []);

  async function action(data: object, success: string) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const response = await fetch('/api/recorder', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      if (!response.ok) throw new Error((await response.json()).error);
      setNotice(success);
      await refresh();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The recorder change failed.');
      return false;
    } finally { setBusy(false); }
  }

  function table(items: Overview['recordings'], archived: boolean) {
    if (!items.length) return <p className="muted">No recordings in this folder.</p>;
    return <Table.ScrollContainer minWidth={570}><Table verticalSpacing="sm">
      <Table.Thead><Table.Tr><Table.Th>Recording</Table.Th><Table.Th>Status</Table.Th><Table.Th>Twitch chat</Table.Th><Table.Th>Size</Table.Th><Table.Th /></Table.Tr></Table.Thead>
      <Table.Tbody>{items.map(item => <Table.Tr key={item.id}>
        <Table.Td><strong>{item.title}</strong><br /><small className="muted">{time(item.startedAt)}</small>
          {item.flags.length > 0 && <div className="muted">{item.flags.join(' · ')}</div>}</Table.Td>
        <Table.Td>{item.status}
          {item.publishedStream ? <div><Link href={'/vods/' + item.publishedStream} prefetch={false}>VOD {item.publishedStream}</Link></div>
            : item.publishPending && <div className="muted">{item.publishError ? 'Publication will retry' : 'Awaiting publication'}</div>}
        </Table.Td>
        <Table.Td>{item.twitchChatStatus
          ? <Badge variant="light" color={chatBadges[item.twitchChatStatus.status].color}>{chatBadges[item.twitchChatStatus.status].label}</Badge>
          : <span className="muted">{item.status === 'recording' || item.publishPending ? 'After publication' : '—'}</span>}
          {item.twitchChatStatus?.status === 'retrying' && <>
            <div><small className="muted">{item.twitchChatStatus.reason}</small></div>
            <Button size="compact-xs" variant="light" mt={4} disabled={busy || item.twitchChatStatus.queued}
              onClick={() => { void action({ action: 'retry-chat', id: item.id }, 'Twitch chat retry requested.'); }}>
              {item.twitchChatStatus.queued ? 'Retry queued' : 'Retry now'}
            </Button>
          </>}
        </Table.Td>
        <Table.Td>{size(item.bytes)}</Table.Td>
        <Table.Td><Button size="xs" variant="default" disabled={busy || item.status === 'recording' || overview.current?.id === item.id}
          onClick={() => { void action({ action: archived ? 'restore' : 'archive', id: item.id }, archived ? 'Recording restored.' : 'Recording archived.'); }}>
          {archived ? 'Restore' : 'Archive'}</Button></Table.Td>
      </Table.Tr>)}</Table.Tbody>
    </Table></Table.ScrollContainer>;
  }

  return <div className="recorder-admin">
    <div className="catalog-page-heading"><h1>Live recorder</h1></div>
    {error && <Alert color="red" role="alert">{error}</Alert>}
    {notice && <Alert role="status">{notice}</Alert>}
    {!overview ? <p className="muted">{error ? 'Recorder status unavailable.' : 'Loading recorder status…'}</p> : <>
      <section className="recorder-panel">
        <Group justify="space-between">
          <Group gap="xs"><Radio size={18} aria-hidden="true" /><h2>{overview.channel}</h2>
            <Badge color={overview.stale ? 'orange' : 'violet'}>{overview.stale ? 'Status stale' : overview.status}</Badge></Group>
          <Button variant="default" disabled={busy} onClick={() => {
            void action({ action: 'pause', paused: !overview.settings.paused },
              overview.settings.paused ? 'Recorder resumed.' : 'Recorder will pause before the next capture.');
          }}>{overview.settings.paused ? 'Resume recorder' : 'Pause new captures'}</Button>
        </Group>
        {overview.message && <p className="muted">{overview.message}</p>}
        {overview.current && <p><strong>{overview.current.title}</strong> · {size(overview.current.bytes)} captured</p>}
        <dl className="recorder-metrics">
          <div><dt>Last update</dt><dd>{time(overview.heartbeat)}</dd></div>
          <div><dt>Last Twitch poll</dt><dd>{time(overview.lastPoll)}</dd></div>
          <div><dt>Last Twitch signal</dt><dd>{time(overview.lastSignal)}</dd></div>
          <div><dt>EventSub</dt><dd>{overview.subscription}</dd></div>
        </dl>
      </section>
      <section className="recorder-panel">
        <h2>Recordings</h2>
        <Tabs defaultValue="live">
          <Tabs.List><Tabs.Tab value="live">Captures ({overview.recordings.length})</Tabs.Tab>
            <Tabs.Tab value="archive">Archived ({overview.archived.length})</Tabs.Tab></Tabs.List>
          <Tabs.Panel value="live">{table(overview.recordings, false)}</Tabs.Panel>
          <Tabs.Panel value="archive">{table(overview.archived, true)}</Tabs.Panel>
        </Tabs>
      </section>
      <details className="recorder-panel">
        <summary>Twitch credentials</summary>
        <form className="recorder-credentials" onSubmit={async event => {
          event.preventDefault();
          if (await action({ action: 'credentials', client_id: clientId, client_secret: clientSecret,
            manual_browser_auth_token: browserToken }, 'Twitch credentials saved.')) {
            setClientId(''); setClientSecret(''); setBrowserToken('');
          }
        }}>
          <TextInput label="Client ID" value={clientId} placeholder={overview.settings.clientId ? 'Configured' : 'Enter client ID'}
            onChange={event => setClientId(event.currentTarget.value)} maxLength={512} />
          <PasswordInput label="Client secret" value={clientSecret} placeholder={overview.settings.clientSecret ? 'Configured' : 'Enter client secret'}
            onChange={event => setClientSecret(event.currentTarget.value)} maxLength={512} autoComplete="off" />
          <PasswordInput label="Browser authorization token" value={browserToken} placeholder={overview.settings.browserAuth ? 'Configured' : 'Enter browser token'}
            onChange={event => setBrowserToken(event.currentTarget.value)} maxLength={512} autoComplete="off" />
          <Button type="submit" loading={busy} disabled={![clientId, clientSecret, browserToken].some(value => value.trim())}>Save credentials</Button>
        </form>
      </details>
    </>}
  </div>;
}
