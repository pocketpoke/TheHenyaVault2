'use client';

import { ActionIcon, Alert, Button, FileButton, Group, Modal, SegmentedControl } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { ArrowUpRight, ChevronLeft, ChevronRight, Shuffle, Trash2, Upload } from 'lucide-react';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FavoriteButton } from './account-controls';
import { ShareAction } from './watch-actions';
import type { Picture } from './catalog';

const batchSize = 60;
type MasonrySize = { width: number; columns: number; gap: number };

function placePictures(pictures: Picture[], { width, columns, gap }: MasonrySize) {
  const tileWidth = (width - (columns - 1) * gap) / columns;
  const bottoms = Array<number>(columns).fill(0);
  const positions = pictures.map(picture => {
    const top = Math.min(...bottoms);
    const column = bottoms.indexOf(top);
    bottoms[column] = top + tileWidth * picture.height / picture.width + gap;
    return { top, left: column * (tileWidth + gap), width: tileWidth };
  });
  return { positions, height: Math.max(0, Math.max(...bottoms) - gap) };
}

function shufflePictures(images: Picture[]) {
  const shuffled = [...images];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

export function Pictures({ images: initialImages, signedIn, canEdit }: { images: Picture[]; signedIn: boolean; canEdit?: boolean }) {
  const [images, setImages] = useState(initialImages);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const uploadInput = useRef<() => void>(null);
  const linkedPicture = useSearchParams().get('picture');
  const [mode, setMode] = useLocalStorage({ key: 'vault-picture-order', defaultValue: 'archive' });
  const [shuffled, setShuffled] = useState<Picture[] | null>(null);
  const ordered = mode === 'shuffle' && shuffled ? shuffled : images;
  const [limit, setLimit] = useState(batchSize);
  const marker = useRef<HTMLDivElement>(null);
  const gallery = useRef<HTMLUListElement>(null);
  const [size, setSize] = useState<MasonrySize | null>(null);
  const visible = useMemo(() => ordered.slice(0, limit), [ordered, limit]);
  const layout = useMemo(() => size ? placePictures(visible, size) : null, [visible, size]);
  const [selected, setSelected] = useState<string>();
  const [opened, setOpened] = useState(false);
  const current = ordered.findIndex(picture => picture.filename === selected);
  const image = ordered[current];

  useEffect(() => setImages(initialImages), [initialImages]);

  useLayoutEffect(() => {
    const element = gallery.current;
    if (!element) return;
    function measure() {
      const style = getComputedStyle(element);
      const width = element.clientWidth;
      const columns = Number(style.getPropertyValue('--picture-columns'));
      const gap = parseFloat(style.columnGap);
      setSize(previous => previous?.width === width && previous.columns === columns && previous.gap === gap
        ? previous : { width, columns, gap });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [images.length]);

  useEffect(() => {
    if (mode === 'shuffle') setShuffled(shufflePictures(images));
    setLimit(batchSize);
  }, [images, mode]);

  useEffect(() => {
    if (!linkedPicture) return;
    if (images.some(picture => picture.filename === linkedPicture)) {
      setSelected(linkedPicture);
      setOpened(true);
    }
  }, [linkedPicture, images]);

  useEffect(() => {
    const target = marker.current;
    if (!target) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setLimit(value => value === limit ? Math.min(limit + batchSize, ordered.length) : value);
      }
    }, { rootMargin: '0px 0px 480px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [limit, ordered]);

  function openPicture(index: number) {
    setSelected(ordered[index]?.filename);
    setOpened(true);
  }

  function closePicture() {
    setOpened(false);
    if (linkedPicture) {
      const url = new URL(window.location.href);
      url.searchParams.delete('picture');
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  }

  function openRandom() {
    const offset = current >= 0 && images.length > 1
      ? 1 + Math.floor(Math.random() * (ordered.length - 1))
      : Math.floor(Math.random() * ordered.length);
    openPicture((Math.max(0, current) + offset) % ordered.length);
  }

  function step(offset: number) {
    if (!ordered.length || deleting) return;
    setSelected(ordered[(current + offset + ordered.length) % ordered.length]?.filename);
  }

  async function uploadPictures(files: File[]) {
    if (!files.length || uploading) return;
    setUploading(true);
    setNotice('');
    setFailure('');
    const added: Picture[] = [];
    let skipped = 0;
    let failed = 0;
    let firstFailure = '';
    for (const file of files) {
      try {
        const response = await fetch('/api/pictures', { method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' }, body: file });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        if (result.picture) added.push(result.picture);
        else skipped++;
      } catch (error) {
        failed++;
        if (!firstFailure) firstFailure = `${file.name}: ${error instanceof Error ? error.message : 'Upload failed.'}`;
      }
    }
    if (added.length) setImages(previous => [...previous, ...added].sort((a, b) => a.filename < b.filename ? -1 : Number(a.filename > b.filename)));
    if (added.length || skipped) setNotice([added.length ? `${added.length} uploaded` : '', skipped ? `${skipped} already in the archive` : ''].filter(Boolean).join(' · '));
    if (failed) setFailure(failed === 1 ? firstFailure : `${failed} uploads failed. ${firstFailure}`);
    uploadInput.current?.();
    setUploading(false);
  }

  async function removePicture(picture: Picture) {
    if (deleting || !window.confirm('Permanently delete this picture from the archive?')) return;
    setDeleting(true);
    setFailure('');
    try {
      const response = await fetch('/api/pictures?' + new URLSearchParams({ filename: picture.filename }), { method: 'DELETE' });
      if (!response.ok) throw new Error((await response.json()).error);
      closePicture();
      setImages(previous => previous.filter(item => item.filename !== picture.filename));
      setNotice('Picture deleted.');
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'The picture could not be deleted.');
    } finally {
      setDeleting(false);
    }
  }

  return <section aria-labelledby="pictures-title">
    <div className="catalog-page-heading picture-heading">
      <div><h1 id="pictures-title">Pictures</h1><p>{ordered.length.toLocaleString('en-US')} {ordered.length === 1 ? 'picture' : 'pictures'}</p></div>
      {(ordered.length > 1 || canEdit) && <div className="picture-order">
        {ordered.length > 1 && <SegmentedControl aria-label="Picture order" value={mode} onChange={setMode}
          data={[{ label: 'Archive order', value: 'archive' }, { label: 'Shuffle', value: 'shuffle' }]} />}
        {ordered.length > 1 && mode === 'shuffle' && <ActionIcon variant="default" size="lg" aria-label="Shuffle again" title="Shuffle again"
          onClick={() => { setShuffled(shufflePictures(images)); setLimit(batchSize); setSelected(undefined); }}>
          <Shuffle size={17} />
        </ActionIcon>}
        {canEdit && <FileButton resetRef={uploadInput} multiple accept="image/jpeg,image/png,image/gif,image/webp,image/avif"
          onChange={files => { void uploadPictures(files); }}>
          {props => <Button {...props} variant="light" loading={uploading} leftSection={<Upload size={16} />}>Add pictures</Button>}
        </FileButton>}
      </div>}
    </div>
    {notice && <Alert role="status" mb="sm">{notice}</Alert>}
    {failure && !opened && <Alert color="red" role="alert" mb="sm">{failure}</Alert>}
    {images.length ? <>
      <ul ref={gallery} className={layout ? 'picture-masonry picture-masonry-positioned' : 'picture-masonry'}
        style={layout ? { height: layout.height } : undefined} aria-label="Picture gallery">
        {visible.map((picture, index) => <li key={picture.url} style={layout?.positions[index]}>
          <button type="button" aria-label={'Open picture ' + (index + 1)} onClick={() => openPicture(index)}>
            <Image src={picture.url} alt="" width={picture.width} height={picture.height}
              sizes="(max-width: 680px) 50vw, (max-width: 1050px) 30vw, (max-width: 1500px) 23vw, 19vw" />
          </button>
        </li>)}
      </ul>
      {limit < ordered.length && <div className="picture-scroll-marker" ref={marker} aria-hidden="true" />}
      <Button className="picture-random" radius="xl" size="md" leftSection={<Shuffle size={18} />}
        onClick={openRandom}>Random</Button>
      <Modal opened={opened} onClose={closePicture} title="Picture viewer" centered size="auto"
        classNames={{ content: 'picture-lightbox', header: 'picture-lightbox-header', body: 'picture-lightbox-body' }}
        overlayProps={{ backgroundOpacity: 0.8, blur: 4 }}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            step(event.key === 'ArrowLeft' ? -1 : 1);
          }
        }}>
        {image && <>
          <div className="picture-lightbox-stage">
            <img src={image.url} alt={'Archive picture ' + (current + 1)} width={image.width} height={image.height} />
          </div>
          {failure && <Alert color="red" role="alert" mt="sm">{failure}</Alert>}
          <div className="picture-lightbox-toolbar">
            <div className="picture-lightbox-stepper">
              <ActionIcon variant="default" size="lg" aria-label="Previous picture" disabled={images.length < 2}
                onClick={() => step(-1)}><ChevronLeft size={19} /></ActionIcon>
              <span aria-live="polite">{current + 1} / {images.length}</span>
              <ActionIcon variant="default" size="lg" aria-label="Next picture" disabled={images.length < 2}
                onClick={() => step(1)}><ChevronRight size={19} /></ActionIcon>
            </div>
            <Group gap={8}>
              {canEdit && <Button color="red" variant="light" loading={deleting} leftSection={<Trash2 size={16} />}
                onClick={() => { void removePicture(image); }}>Delete</Button>}
              {signedIn && <FavoriteButton key={image.filename} kind="picture" id={image.filename} />}
              <ShareAction href={'/pictures?' + new URLSearchParams({ picture: image.filename })} title="Share picture" />
              <Button component="a" href={image.url} target="_blank" rel="noreferrer" variant="default"
                rightSection={<ArrowUpRight size={16} />}>Open full size</Button>
            </Group>
          </div>
        </>}
      </Modal>
    </> : <p className="empty">No pictures are in the archive yet.</p>}
  </section>;
}
