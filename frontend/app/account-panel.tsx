'use client';

import { ActionIcon, Alert, Button, Group, Modal, PasswordInput, SegmentedControl, TextInput } from '@mantine/core';
import { ChevronLeft, Clapperboard, LogOut, Settings, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, useTransition, type FormEvent, type ReactNode } from 'react';
import type { AccountOverviewData, FavoriteKind, PlaybackSource } from './accounts';
import type { Model, Picture, Song, Stream } from './catalog';
import { KaraokeCard } from './karaoke';
import { ModelCard } from './model-gallery';
import { RecordingStreamCard, WatchProgressCard } from './stream-card';

async function submitAccount(action: string, data?: object) {
  const response = await fetch('/api/account/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data ?? {}),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error || 'Something went wrong. Please try again.');
  }
}

export function AccountForm({ mode }: { mode: 'login' | 'register' }) {
  const registration = mode === 'register';
  const params = useSearchParams();
  const afterAuth = params.get('next') === '/headpat' ? '/headpat' : '/account';
  const formQuery = afterAuth === '/headpat' ? '?next=%2Fheadpat' : '';
  const deleted = !registration && params.get('deleted') === '1';
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setPending(true);
    setError('');
    try {
      await submitAccount(mode, data);
      window.location.replace(afterAuth);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Please try again.');
      setPending(false);
    }
  }

  return <section className="account-form" aria-labelledby="account-form-title">
    <h1 id="account-form-title">{registration ? 'Create an account' : 'Sign in'}</h1>
    {deleted && <Alert mt="md" role="status">Your account has been deleted.</Alert>}
    <form method="post" action={'/api/account/' + mode} onSubmit={submit}>
      <TextInput label="Username" name="username" autoComplete="username" required maxLength={24}
        description={registration ? '3–24 characters with at least one letter. Numbers and underscores are allowed.' : undefined} />
      <PasswordInput label="Password" name="password" required maxLength={256}
        autoComplete={registration ? 'new-password' : 'current-password'}
        description={registration ? '8–128 characters' : undefined} />
      {registration && <PasswordInput label="Confirm password" name="confirmation" required maxLength={256}
        autoComplete="new-password" />}
      {error && <Alert role="alert" color="red">{error}</Alert>}
      <Button type="submit" loading={pending} fullWidth>{registration ? 'Create account' : 'Sign in'}</Button>
    </form>
    <p className="muted">{registration ? 'Already have an account?' : 'New to the Vault?'}{' '}
      <Link href={(registration ? '/account/login' : '/account/register') + formQuery} prefetch={false}>
        {registration ? 'Sign in' : 'Create an account'}
      </Link>
    </p>
  </section>;
}

export function AccountSettings({ preferredSource }: { preferredSource: PlaybackSource }) {
  const router = useRouter();
  const [source, setSource] = useState(preferredSource);
  const [savedSource, setSavedSource] = useState(preferredSource);
  const [pending, setPending] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ section: string; message: string; failed: boolean } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function save(action: 'playback-source' | 'password' | 'delete', data: object, form?: HTMLFormElement) {
    if (pending) return;
    setPending(action);
    setFeedback(null);
    try {
      await submitAccount(action, data);
      if (action === 'delete') {
        window.location.replace('/account/login?deleted=1');
        return;
      }
      if (action === 'playback-source') setSavedSource(source);
      form?.reset();
      setFeedback({ section: action, message: action === 'password'
        ? 'Password changed. Other sessions have been signed out.' : 'Default playback source saved.', failed: false });
      router.refresh();
    } catch (error) {
      setFeedback({ section: action, message: error instanceof Error ? error.message : 'Please try again.', failed: true });
    } finally {
      setPending(null);
    }
  }

  function submitPassword(event: FormEvent<HTMLFormElement>, action: 'password' | 'delete') {
    event.preventDefault();
    const form = event.currentTarget;
    void save(action, { ...Object.fromEntries(new FormData(form)), confirmed: action === 'delete' }, form);
  }

  function notice(section: string) {
    return feedback?.section === section ? <Alert color={feedback.failed ? 'red' : 'green'}
      role={feedback.failed ? 'alert' : 'status'}>{feedback.message}</Alert> : null;
  }

  return <div className="account-settings">
    <Link className="back" href="/account" prefetch={false}><ChevronLeft size={17} /> Account</Link>
    <div className="catalog-page-heading"><h1>Account settings</h1></div>
    <section className="account-settings-card" aria-labelledby="playback-settings">
      <h2 id="playback-settings">Default playback source</h2>
      <p className="muted">Used when opening a VOD without a saved position or an explicit source.</p>
      <Group gap={10}>
        <SegmentedControl aria-label="Default playback source" value={source} disabled={pending !== null}
          data={[{ label: 'Twitch', value: 'twitch' }, { label: 'YouTube', value: 'youtube' }]}
          onChange={value => setSource(value === 'youtube' ? 'youtube' : 'twitch')} />
        <Button variant="default" disabled={source === savedSource || pending !== null}
          loading={pending === 'playback-source'} onClick={() => save('playback-source', { source })}>Save preference</Button>
      </Group>
      {notice('playback-source')}
    </section>
    <section className="account-settings-card" aria-labelledby="password-settings">
      <h2 id="password-settings">Change password</h2>
      <form method="post" action="/api/account/password" onSubmit={event => submitPassword(event, 'password')}>
        <PasswordInput label="Current password" name="currentPassword" autoComplete="current-password" maxLength={256} required />
        <PasswordInput label="New password" name="newPassword" description="8–128 characters" autoComplete="new-password" maxLength={256} required />
        <PasswordInput label="Confirm new password" name="confirmation" autoComplete="new-password" maxLength={256} required />
        {notice('password')}
        <Button type="submit" disabled={pending !== null} loading={pending === 'password'}>Change password</Button>
      </form>
    </section>
    <section className="account-settings-card" aria-labelledby="delete-settings">
      <h2 id="delete-settings">Delete account</h2>
      <p className="muted">Permanently remove your account, watch progress, history, and favorites.</p>
      <Button variant="light" color="red" leftSection={<Trash2 size={16} />} disabled={pending !== null}
        onClick={() => { setFeedback(null); setConfirmDelete(true); }}>Delete account</Button>
    </section>
    <Modal opened={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete your account?" centered
      withCloseButton={pending !== 'delete'} closeOnClickOutside={pending !== 'delete'} closeOnEscape={pending !== 'delete'}>
      <form className="account-delete-form" method="post" action="/api/account/delete" onSubmit={event => submitPassword(event, 'delete')}>
        <p>This permanently deletes your account and saved activity. Enter your current password to confirm.</p>
        <PasswordInput label="Current password" name="currentPassword" autoComplete="current-password" maxLength={256} required />
        {notice('delete')}
        <Group justify="flex-end">
          <Button variant="default" disabled={pending === 'delete'} data-autofocus onClick={() => setConfirmDelete(false)}>Cancel</Button>
          <Button type="submit" color="red" loading={pending === 'delete'}>Delete account</Button>
        </Group>
      </form>
    </Modal>
  </div>;
}

function OverviewSection({ title, cards, empty, models = false, moreHref, action }: {
  title: string; cards: ReactNode[]; empty: string; models?: boolean; moreHref?: string; action?: ReactNode;
}) {
  return <section className="account-section" aria-label={title}>
    <div className="section-heading"><h2>{title}</h2>{action}</div>
    {cards.length ? <div className={models ? 'models-page models-grid' : 'media-grid'}>{cards}</div>
      : <p className="muted">{empty}</p>}
    {moreHref && <div className="account-load-more"><Button component={Link} href={moreHref} prefetch={false} scroll={false}
      variant="default" aria-label={'Load more ' + title.toLowerCase().replace(/ \(\d+\)$/, '')}>Load More</Button></div>}
  </section>;
}

function UnavailableCard({ title }: { title: string }) {
  return <article className="media-card">
    <div className="cover"><Clapperboard aria-hidden="true" /></div>
    <h3>{title}</h3>
    <p>Unavailable</p>
  </article>;
}

export function AccountOverview({ username, activity, streams, models, songs, pictures }: {
  username: string; activity: AccountOverviewData; streams: Stream[]; models: Model[]; songs: Song[]; pictures: Picture[];
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [editingActivity, setEditingActivity] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const router = useRouter();
  const params = useSearchParams();
  const vods = new Map(streams.flatMap(stream => stream.recordings.map(recording => [recording.vodId, stream] as const)));
  const catalogSongs = new Map(songs.map(song => [song.folder, song]));
  const catalogModels = new Map(models.map(model => [model.slug, model]));
  const catalogPictures = new Map(pictures.map(picture => [picture.filename, picture]));
  const activityBusy = editingActivity || refreshing;

  async function editActivity(action: 'remove-progress' | 'remove-history' | 'clear-history' | 'favorite', data?: object) {
    if (activityBusy) return;
    setEditingActivity(true);
    setError('');
    try {
      await submitAccount(action, data);
      setConfirmClear(false);
      startRefresh(() => router.refresh());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Please try again.');
    } finally {
      setEditingActivity(false);
    }
  }

  function removableCard(key: string | number, card: ReactNode, label: string, onRemove: () => void) {
    return <div key={key} className="account-removable-card">
      {card}
      <ActionIcon size="lg" radius="xl" variant="default" className="account-remove-card"
        aria-label={label} title={label} disabled={activityBusy} onClick={onRemove}><X size={18} /></ActionIcon>
    </div>;
  }

  function removableFavorite(kind: FavoriteKind, id: string, card: ReactNode, title: string) {
    return removableCard(id, card, `Remove ${title} from favorites`,
      () => editActivity('favorite', { kind, id, favorite: false }));
  }

  function moreHref(section: 'progress' | 'history', limit: number | null) {
    if (limit === null) return undefined;
    const query = new URLSearchParams(params.toString());
    query.set(section, String(limit));
    return '/account?' + query;
  }

  function vodCard(key: string | number, id: string, options: {
    source?: string; youtubeIndex?: string; meta?: string;
  } = {}) {
    const stream = vods.get(id);
    if (!stream) return <UnavailableCard key={key} title={`Stream ${id}`} />;
    return <RecordingStreamCard key={key} stream={stream} vodId={id} {...options} />;
  }

  async function signOut() {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await submitAccount('logout');
      window.location.replace('/vods');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Please try again.');
      setPending(false);
    }
  }

  return <div className="account-overview">
    <div className="catalog-page-heading account-heading">
      <div><h1>Account</h1><p className="muted">Signed in as {username}</p></div>
      <Group gap={8}>
        <Button component={Link} href="/account/settings" prefetch={false} variant="default"
          leftSection={<Settings size={17} />}>Settings</Button>
        <Button variant="default" loading={pending} leftSection={<LogOut size={17} />} onClick={signOut}>Sign out</Button>
      </Group>
    </div>
    {error && !confirmClear && <Alert role="alert" color="red">{error}</Alert>}
    <div className="account-panels">
      <OverviewSection title="Continue watching" empty="Nothing to resume yet." moreHref={moreHref('progress', activity.nextProgressLimit)}
        cards={activity.progress.map(entry => {
          const stream = vods.get(entry.vod_id);
          return removableCard(entry.vod_id, stream ? <WatchProgressCard stream={stream} entry={entry} />
            : <UnavailableCard title={`Stream ${entry.vod_id}`} />, 'Remove stream ' + entry.vod_id + ' from Continue Watching',
          () => editActivity('remove-progress', { vodId: entry.vod_id }));
        })} />
      <OverviewSection title="Favorite Streams" empty="No favorite streams yet."
        cards={activity.favoriteVods.map(item => removableFavorite('vod', item.vod_id, vodCard(item.vod_id, item.vod_id), `stream ${item.vod_id}`))} />
      <OverviewSection title="Favorite Music" empty="No favorite music yet."
        cards={activity.favoriteSongs.map(item => {
          const song = catalogSongs.get(item.song_folder);
          const card = song ? <KaraokeCard song={song} /> : <UnavailableCard title={item.song_folder} />;
          return removableFavorite('karaoke', item.song_folder, card, song?.title ?? item.song_folder);
        })} />
      <OverviewSection title="Favorite Models" empty="No favorite models yet." models
        cards={activity.favoriteModels.map(item => {
          const model = catalogModels.get(item.model_slug);
          const card = model ? <ModelCard model={model} /> : <UnavailableCard title={item.model_slug} />;
          return removableFavorite('model', item.model_slug, card, model?.dir_name ?? item.model_slug);
        })} />
      <OverviewSection title="Favorite Pictures" empty="No favorite pictures yet."
        cards={activity.favoritePictures.map((item, index) => {
          const picture = catalogPictures.get(item.filename);
          const title = `picture ${index + 1}`;
          const card = picture ? <Link className="media-card" href={'/pictures?' + new URLSearchParams({ picture: picture.filename })}
            prefetch={false} aria-label={'Open favorite ' + title}>
            <div className="cover account-picture-cover"><Image src={picture.url} alt="" width={picture.width} height={picture.height}
              sizes="(max-width: 680px) 50vw, (max-width: 1200px) 30vw, 24vw" /></div>
          </Link> : <UnavailableCard title="Picture" />;
          return removableFavorite('picture', item.filename, card, title);
        })} />
      <OverviewSection title={`Watch history (${activity.historyCount})`} empty="No watch history yet." moreHref={moreHref('history', activity.nextHistoryLimit)}
        action={activity.historyCount > 0 && <Button variant="default" color="red" leftSection={<Trash2 size={16} />}
          disabled={activityBusy} onClick={() => { setError(''); setConfirmClear(true); }}>Clear History</Button>}
        cards={activity.history.map(entry => removableCard(entry.id, vodCard(entry.id, entry.vod_id, {
          source: entry.source, youtubeIndex: entry.yt_index,
          meta: new Date(entry.watched_at * 1000).toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' }),
        }), 'Remove stream ' + entry.vod_id + ' from Watch History',
        () => editActivity('remove-history', { entryId: entry.id })))} />
    </div>
    <Modal opened={confirmClear} onClose={() => { setConfirmClear(false); setError(''); }} title="Clear watch history?" centered
      withCloseButton={!editingActivity} closeOnEscape={!editingActivity} closeOnClickOutside={!editingActivity}>
      <p>Remove all entries from your watch history? Your saved watch progress and favorites will still be available.</p>
      {error && <Alert role="alert" color="red" mt="md">{error}</Alert>}
      <Group justify="flex-end" mt="lg">
        <Button variant="default" data-autofocus disabled={editingActivity}
          onClick={() => { setConfirmClear(false); setError(''); }}>Cancel</Button>
        <Button color="red" loading={editingActivity} onClick={() => editActivity('clear-history')}>Clear History</Button>
      </Group>
    </Modal>
  </div>;
}
