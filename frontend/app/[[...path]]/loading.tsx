'use client';

import { usePathname } from 'next/navigation';
import './loading.css';

function Block({ shape }: { shape: string }) {
  return <div className={`loading-block loading-${shape}`} />;
}

function Cards() {
  return <div className="media-grid">
    {Array.from({ length: 8 }, (_, index) => <div className="loading-card" key={index}>
      <Block shape="tile" />
      <Block shape="line" /><Block shape="short-line" />
    </div>)}
  </div>;
}

const pictureRatios = ['4 / 3', '16 / 9', '1 / 1', '3 / 4', '5 / 4', '16 / 9', '4 / 5', '3 / 2', '1 / 1'];

function PicturesLoading() {
  return <div className="vault-loading">
    <span className="loading-status" role="status">Loading pictures…</span>
    <div aria-hidden="true">
      <div className="catalog-page-heading picture-heading">
        <div><h1>Pictures</h1><Block shape="picture-count" /></div>
        <div className="picture-order"><Block shape="picture-order" /></div>
      </div>
      <ul className="picture-masonry loading-picture-masonry">
        {Array.from({ length: 25 }, (_, index) => <li key={index}>
          <div className="loading-block loading-picture-tile" style={{ aspectRatio: pictureRatios[index % pictureRatios.length] }} />
        </li>)}
      </ul>
      <div className="picture-random loading-block loading-picture-random" />
    </div>
  </div>;
}

export default function Loading() {
  const [, section, detail] = (usePathname() ?? '').split('/');
  if (section === 'pictures') return <PicturesLoading />;
  const watch = (section === 'vods' || section === 'music') && Boolean(detail);
  const model = section === 'models' && Boolean(detail);
  const catalog = !detail && ['vods', 'models', 'music'].includes(section);
  const home = !section;

  return <div className="vault-loading">
    <span className="loading-status" role="status">Loading page…</span>
    <div aria-hidden="true" aria-busy="true">
      {watch || model ? <>
        <Block shape="back" />
        <div className={model ? 'model-showcase' : 'watch'}>
          <div className="loading-card"><Block shape={model ? 'model' : 'tile'} />
            {!model && <><Block shape="line" /><Block shape="short-line" /></>}
          </div>
          <div className="loading-panel">
            <Block shape="line" /><Block shape="short-line" />
            <Block shape="line" /><Block shape="line" /><Block shape="short-line" />
          </div>
        </div>
      </> : <>
        {!home && <Block shape="heading" />}
        {(catalog || home) && <Block shape="hero" />}
        {section === 'live' && <Block shape="replay" />}
        {['account', 'admin', 'headpat', 'stats', 'search'].includes(section) && <Block shape="panel-block" />}
      </>}
      {section !== 'live' && <>
        {(home || catalog || watch) && <Block shape="subheading" />}
        <Cards />
      </>}
    </div>
  </div>;
}
