'use client';

import { ActionIcon, Button, Checkbox, Group, Menu, Modal, TextInput, type ButtonProps } from '@mantine/core';
import { Clipboard, Download, FileText, Scissors, Share2, Video } from 'lucide-react';
import { useState, type FormEvent } from 'react';

function timeLabel(seconds: number) {
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  const tail = String(whole % 60).padStart(2, '0');
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + tail : minutes + ':' + tail;
}

function parseTime(value: string) {
  const parts = value.trim().split(':');
  if (parts.length > 3 || parts.some((part, index) =>
    !(index === parts.length - 1 ? /^\d+(?:\.\d+)?$/ : /^\d+$/).test(part))) return NaN;
  const numbers = parts.map(Number);
  if (numbers.slice(1).some(part => part >= 60)) return NaN;
  return numbers.reduce((seconds, part) => seconds * 60 + part, 0);
}

export function ShareAction({ href, title, duration = 0, getTime, iconOnly = false, variant = 'default' }: {
  href: string; title: string; duration?: number; getTime?: () => number; iconOnly?: boolean; variant?: ButtonProps['variant'];
}) {
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBase, setShareBase] = useState('');
  const [includeTime, setIncludeTime] = useState(false);
  const [shareTime, setShareTime] = useState(0);
  const [copyMessage, setCopyMessage] = useState('');
  const link = shareBase ? shareBase + href +
    (includeTime ? (href.includes('?') ? '&' : '?') + new URLSearchParams({ t: String(shareTime) }) : '') : '';

  function openShare() {
    setShareBase(window.location.origin);
    setShareTime(Math.floor(getTime?.() ?? 0));
    setIncludeTime(false);
    setCopyMessage('');
    setShareOpen(true);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopyMessage('Link copied.');
    } catch {
      setCopyMessage('Select the link and copy it manually.');
    }
  }

  return <>
    {iconOnly ? <ActionIcon type="button" size={43} variant="transparent" radius="xl"
      aria-label={title} title={title} onClick={openShare}><Share2 size={15} /></ActionIcon>
      : <Button type="button" size={getTime ? 'compact-sm' : undefined} variant={variant} radius={getTime ? 'xl' : undefined}
        leftSection={<Share2 size={15} />} onClick={openShare}>Share</Button>}
    <Modal opened={shareOpen} onClose={() => setShareOpen(false)} title={title} centered>
      <TextInput label="Share link" value={link} readOnly onFocus={event => event.currentTarget.select()} />
      {getTime && <Checkbox mt="md" label={'Start at ' + timeLabel(shareTime)} checked={includeTime} disabled={duration <= 0}
        onChange={event => { setIncludeTime(event.currentTarget.checked); setCopyMessage(''); }} />}
      <div className="watch-dialog-footer">
        <span role="status">{copyMessage}</span>
        <Button leftSection={<Clipboard size={16} />} onClick={copyLink}>Copy link</Button>
      </div>
    </Modal>
  </>;
}

export default function WatchActions({
  stream, recording, samplePlatform, videoDownload, chatDownload, duration, getTime,
}: {
  stream: number; recording?: string; samplePlatform: string | null; videoDownload: string | null; chatDownload: string | null;
  duration: number; getTime: () => number;
}) {
  const [clipOpen, setClipOpen] = useState(false);
  const [startText, setStartText] = useState('');
  const [endText, setEndText] = useState('');
  const [clipError, setClipError] = useState('');
  const [creating, setCreating] = useState(false);
  const streamHref = '/vods/' + stream + (recording ? '?' + new URLSearchParams({ recording }) : '');
  const start = parseTime(startText);
  const end = parseTime(endText);
  const clipValid = Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end <= duration &&
    end - start >= 0.25 && end - start <= 1800;

  function setClipRange(from: number, to: number) {
    setStartText(timeLabel(from));
    setEndText(timeLabel(to));
    setClipError('');
  }

  function openClip() {
    const playhead = Math.min(duration, getTime());
    const from = Math.min(playhead, Math.max(0, duration - 30));
    setClipRange(from, Math.min(duration, from + 30));
    setClipOpen(true);
  }

  async function createClip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!clipValid || !recording || creating) return;
    setCreating(true);
    setClipError('');
    try {
      const response = await fetch('/clip', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recording, platform: samplePlatform, start, end }),
      });
      if (!response.ok) {
        const details = await response.json().catch(() => ({}));
        throw new Error(details.error || 'The clip could not be created.');
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'henya-' + stream + '-clip.mp4';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setClipOpen(false);
    } catch (error) {
      setClipError(error instanceof Error ? error.message : 'The clip could not be created.');
    } finally {
      setCreating(false);
    }
  }

  return <>
    <Group gap={7} className="watch-actions">
      {videoDownload && <Button type="button" size="compact-sm" variant="default" radius="xl"
        leftSection={<Scissors size={15} />} disabled={duration <= 0} onClick={openClip}>Create clip</Button>}
      <ShareAction href={streamHref} title="Share stream" duration={duration} getTime={getTime} />
      {(videoDownload || chatDownload) && <Menu position="bottom-end" shadow="md">
        <Menu.Target>
          <Button type="button" size="compact-sm" variant="default" radius="xl"
            leftSection={<Download size={15} />}>Download</Button>
        </Menu.Target>
        <Menu.Dropdown>
          {videoDownload && <Menu.Item component="a" href={videoDownload} download
            leftSection={<Video size={16} />}>Video</Menu.Item>}
          {chatDownload && <Menu.Item component="a" href={chatDownload} download
            leftSection={<FileText size={16} />}>Chat replay</Menu.Item>}
        </Menu.Dropdown>
      </Menu>}
    </Group>
    <Modal opened={clipOpen} onClose={() => setClipOpen(false)} title="Create clip" centered
      closeOnEscape={!creating} closeOnClickOutside={!creating} withCloseButton={!creating}>
      <form onSubmit={createClip}>
        <Group gap={6} mb="md">
          {[30, 60, 120].map(seconds => <Button key={seconds} size="compact-sm" variant="light" type="button"
            disabled={creating || getTime() < 1} onClick={() => {
              const time = Math.min(getTime(), duration);
              setClipRange(Math.max(0, time - seconds), time);
            }}>{seconds === 120 ? 'Last 2 min' : 'Last ' + seconds + ' sec'}</Button>)}
        </Group>
        <div className="clip-fields">
          <div><TextInput label="Start" value={startText} placeholder="0:00" disabled={creating}
            onChange={event => setStartText(event.currentTarget.value)} />
            <Button variant="subtle" size="compact-sm" type="button" disabled={creating}
              onClick={() => setStartText(timeLabel(getTime()))}>Set start to playhead</Button></div>
          <div><TextInput label="End" value={endText} placeholder="0:30" disabled={creating}
            onChange={event => setEndText(event.currentTarget.value)} />
            <Button variant="subtle" size="compact-sm" type="button" disabled={creating}
              onClick={() => setEndText(timeLabel(getTime()))}>Set end to playhead</Button></div>
        </div>
        <div className="watch-dialog-footer">
          <span role="status">{clipError || (clipValid ? timeLabel(end - start) + ' clip' : 'Enter a valid range within the video.')}</span>
          <Button type="submit" loading={creating} disabled={!clipValid} leftSection={<Download size={16} />}>Download clip</Button>
        </div>
      </form>
    </Modal>
  </>;
}
