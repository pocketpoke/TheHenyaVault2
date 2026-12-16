'use client';

import { Button, Group, NumberInput, Progress, TextInput } from '@mantine/core';
import { Download } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

type Job = {
  status: 'queued' | 'downloading' | 'retrying' | 'awaiting_approval' | 'cancelled' | 'done' | 'failed';
  updatedAt?: string;
  preview?: { width?: number; height: number; fps?: number };
  part?: number | null;
  stage?: 'checking' | 'video' | 'playback' | 'chat' | null;
  percent?: number | null;
  error?: string;
  nextRetryAt?: string | null;
  chatStatus?: 'attached' | 'unavailable' | 'failed';
};

export function YoutubeVodImport({ stream, recording, twitchPart, disabled }: {
  stream: number; recording?: string; twitchPart: number | null; disabled: boolean;
}) {
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [part, setPart] = useState<string | number | undefined>(undefined);
  const selectedPart = part ?? twitchPart ?? '';
  const validPart = selectedPart === '' || (typeof selectedPart === 'number' && Number.isInteger(selectedPart) && selectedPart >= 1 && selectedPart <= 9999);
  const [job, setJob] = useState<Job | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const watched = useRef(false);
  const endpoint = '/api/vod-admin/youtube';

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(`${endpoint}?stream=${stream}`, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error('Import status unavailable');
        const { job: latest }: { job: Job | null } = await response.json();
        if (controller.signal.aborted) return;
        setJob(latest);
        if (latest?.status === 'queued' || latest?.status === 'downloading' || latest?.status === 'retrying') watched.current = true;
        if (latest?.status === 'done' && watched.current) {
          watched.current = false;
          router.refresh();
        }
      } catch {
        // Try again after a temporary connection failure.
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 2500);
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [router, stream]);

  async function submit(action?: 'retry' | 'cancel' | 'approve') {
    setSubmitting(true);
    setError('');
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action ? { action, stream, updatedAt: job?.updatedAt } : { recording, url, part: selectedPart === '' ? null : selectedPart }) });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? 'The import could not be started.');
      watched.current = true;
      setJob(result.job);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The import could not be started.');
    } finally {
      setSubmitting(false);
    }
  }

  const pending = job?.status === 'queued' || job?.status === 'downloading' || job?.status === 'retrying' || job?.status === 'awaiting_approval';
  return <section className="vod-edit-section vod-edit-recording" aria-label="Import YouTube recording">
    <h2>Import YouTube recording</h2>
    <TextInput label="YouTube video URL" placeholder="https://www.youtube.com/watch?v=…" maxLength={500}
      description={!recording ? 'Select the Twitch recording to link first.' : undefined}
      value={url} onChange={event => setUrl(event.currentTarget.value)}
      onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
    <NumberInput label="YouTube part number" placeholder="Unnumbered" description="Leave blank for an unnumbered YouTube recording."
      min={1} max={9999} allowDecimal={false} value={selectedPart} onChange={setPart} disabled={pending || submitting} />
    <Button type="button" size="compact-sm" variant="light" leftSection={<Download size={15} />}
      disabled={disabled || !recording || !url.trim() || !validPart || pending} loading={submitting} onClick={() => void submit()}>Check available quality</Button>
    {job?.part != null && <p>YouTube · Part {job.part}</p>}
    {(error || job?.error) && <p role="alert">{error || job?.error}</p>}
    {job?.status === 'queued' && <p role="status">Waiting for the recorder to start the import.</p>}
    {job?.status === 'downloading' && <div>
      <p role="status">{job.stage === 'checking' ? 'Checking the best quality YouTube is offering…'
        : job.stage === 'playback' ? 'Preparing the playback copy…'
        : job.stage === 'chat' ? 'Downloading chat replay…'
          : job.percent != null ? `Downloading media · ${Math.floor(job.percent)}% of current file`
            : 'Downloading the YouTube recording…'}</p>
      {job.percent != null
        ? <Progress value={job.percent} aria-label="Current media file download progress" />
        : <div role="progressbar" aria-label="YouTube import in progress">
          <Progress value={100} striped animated aria-hidden="true" />
        </div>}
    </div>}
    {job?.status === 'retrying' && job.nextRetryAt && <p role="status">Next retry{' '}
      <time dateTime={job.nextRetryAt}>{new Date(job.nextRetryAt).toLocaleString()}</time>.
    </p>}
    {job?.status === 'awaiting_approval' && job.preview && <p role="status">
      YouTube is offering <strong>{job.preview.height}p</strong>
      {job.preview.width ? ` (${job.preview.width} × ${job.preview.height})` : ''}
      {job.preview.fps ? ` at ${job.preview.fps} fps` : ''}. Approve to start the download.
    </p>}
    {(job?.status === 'retrying' || job?.status === 'queued' || job?.status === 'awaiting_approval') && <Group gap="xs">
      {job.status === 'awaiting_approval' && job.preview && <Button type="button" size="compact-sm" disabled={submitting || disabled}
        onClick={() => void submit('approve')}>Approve {job.preview.height}p download</Button>}
      {job.status === 'retrying' && <Button type="button" size="compact-sm" variant="light" disabled={submitting}
        onClick={() => void submit('retry')}>Retry now</Button>}
      <Button type="button" size="compact-sm" variant="default" disabled={submitting}
        onClick={() => void submit('cancel')}>Cancel</Button>
    </Group>}
    {job?.status === 'cancelled' && <p role="status">Automatic retries cancelled.</p>}
    {job?.status === 'done' && <p role="status">{job.chatStatus === 'attached' ? 'YouTube recording and chat replay added.'
      : job.chatStatus === 'failed' ? 'YouTube recording added. Chat replay download failed.'
        : 'YouTube recording added. No chat replay was available.'}</p>}
  </section>;
}
