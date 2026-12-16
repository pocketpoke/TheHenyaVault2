'use client';

import { Button, Group, NumberInput, TextInput } from '@mantine/core';
import { Download } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

type Job = {
  status: 'queued' | 'downloading' | 'retrying' | 'cancelled' | 'done' | 'failed';
  part?: number | null;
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

  async function submit(action?: 'retry' | 'cancel') {
    setSubmitting(true);
    setError('');
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action ? { action, stream } : { recording, url, part: selectedPart === '' ? null : selectedPart }) });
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

  const pending = job?.status === 'queued' || job?.status === 'downloading' || job?.status === 'retrying';
  return <section className="vod-edit-section vod-edit-recording" aria-label="Import YouTube recording">
    <h2>Import YouTube recording</h2>
    <TextInput label="YouTube video URL" placeholder="https://www.youtube.com/watch?v=…" maxLength={500}
      description={!recording ? 'Select the Twitch recording to link first.' : undefined}
      value={url} onChange={event => setUrl(event.currentTarget.value)}
      onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
    <NumberInput label="YouTube part number" placeholder="Unnumbered" description="Leave blank for an unnumbered YouTube recording."
      min={1} max={9999} allowDecimal={false} value={selectedPart} onChange={setPart} disabled={pending || submitting} />
    <Button type="button" size="compact-sm" variant="light" leftSection={<Download size={15} />}
      disabled={disabled || !recording || !url.trim() || !validPart || pending} loading={submitting} onClick={() => void submit()}>Download into Vault</Button>
    {job?.part != null && <p>YouTube · Part {job.part}</p>}
    {(error || job?.error) && <p role="alert">{error || job?.error}</p>}
    {job?.status === 'queued' && <p role="status">Waiting for the recorder to start the import.</p>}
    {job?.status === 'downloading' && <p role="status">Downloading the YouTube recording.</p>}
    {job?.status === 'retrying' && job.nextRetryAt && <p role="status">Next retry{' '}
      <time dateTime={job.nextRetryAt}>{new Date(job.nextRetryAt).toLocaleString()}</time>.
    </p>}
    {(job?.status === 'retrying' || job?.status === 'queued') && <Group gap="xs">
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
