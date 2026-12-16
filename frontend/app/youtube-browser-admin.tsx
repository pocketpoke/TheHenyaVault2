'use client';

import { Alert, Button, Group, Stack } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';

type BrowserStatus = { open: boolean; saved: boolean };
const size = { width: 960, height: 720 };

async function browserRequest(action: string, data?: object, signal?: AbortSignal) {
  const response = await fetch('/api/admin/youtube-browser', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...data }), signal,
  });
  if (!response.ok) throw new Error((await response.json()).error);
  return response;
}

export function YouTubeBrowserAdmin() {
  const [status, setStatus] = useState<BrowserStatus>();
  const [frame, setFrame] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef(Promise.resolve());
  const browser = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    browserRequest('status', undefined, controller.signal).then(response => response.json())
      .then(setStatus).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!status?.open) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let image = '';
    async function refresh() {
      try {
        const response = await browserRequest('frame', undefined, controller.signal);
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        const next = URL.createObjectURL(blob);
        URL.revokeObjectURL(image);
        image = next;
        setFrame(image);
        timer = setTimeout(refresh, 650);
      } catch (failure) {
        if (controller.signal.aborted) return;
        setError(failure instanceof Error ? failure.message : 'The browser connection was lost.');
        setStatus(previous => previous && { ...previous, open: false });
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
      URL.revokeObjectURL(image);
      setFrame('');
    };
  }, [status?.open]);

  async function change(action: string) {
    setBusy(true);
    setError('');
    try {
      await input.current;
      const response = await browserRequest(action);
      setStatus(await response.json());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The browser action failed.');
    } finally {
      setBusy(false);
    }
  }

  function interact(action: string, data: object) {
    if (busy) return;
    input.current = input.current.then(async () => { await browserRequest(action, data); }).catch(failure => {
      setError(failure instanceof Error ? failure.message : 'The browser action failed.');
    });
  }

  return <Stack className="youtube-browser-admin">
    <div className="catalog-page-heading">
      <h1>YouTube sign-in</h1>
      <p className="muted">Sign in to YouTube in the browser below, then save the session for VOD and chat downloads.</p>
    </div>
    <Group>
      {status?.open ? <>
        <Button onClick={() => void change('save')} loading={busy}>Save YouTube session</Button>
        <Button variant="default" onClick={() => void change('close')} disabled={busy}>Close browser</Button>
      </> : <Button onClick={() => void change('start')} loading={busy}>Open sign-in browser</Button>}
      {status?.saved && <Button variant="light" color="red" onClick={() => void change('clear')} disabled={busy}>Clear saved session</Button>}
    </Group>
    <p role="status">{status?.saved ? 'A YouTube session is saved.' : 'No YouTube session is saved.'}</p>
    {error && <Alert color="red" role="alert">{error}</Alert>}
    {status?.open && <div ref={browser} className="youtube-browser-screen" tabIndex={0} aria-label="Remote YouTube sign-in browser"
      onClick={event => {
        if (!frame) return;
        browser.current?.focus();
        const rect = event.currentTarget.getBoundingClientRect();
        const x = Math.min(size.width - 1, Math.floor((event.clientX - rect.left) * size.width / rect.width));
        const y = Math.min(size.height - 1, Math.floor((event.clientY - rect.top) * size.height / rect.height));
        interact('click', { x, y });
      }}
      onWheel={event => interact('scroll', { delta: Math.max(-720, Math.min(720, Math.round(event.deltaY))) })}
      onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
          event.preventDefault();
          interact('key', { key: 'Control+a' });
        } else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1) {
          event.preventDefault();
          interact('text', { text: event.key });
        } else if (['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'Home', 'End', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
          event.preventDefault();
          if (event.key === 'Escape') browser.current?.blur();
          interact('key', { key: event.key === 'Tab' && event.shiftKey ? 'Shift+Tab' : event.key });
        }
      }}
      onPaste={event => {
        event.preventDefault();
        const text = event.clipboardData.getData('text');
        if (text && text.length <= 256) interact('text', { text });
      }}>
      {frame ? <img src={frame} alt="YouTube browser screen" draggable={false} /> : <p>Opening browser…</p>}
    </div>}
  </Stack>;
}
