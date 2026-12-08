'use client';

import { usePathname } from 'next/navigation';
import './loading.css';

function Block({ shape }: { shape: string }) {
  return <div className={`loading-block loading-${shape}`} />;
}

function Cards({ pictures = false }: { pictures?: boolean }) {
  return <div className={`media-grid${pictures ? ' loading-picture-grid' : ''}`}>
    {Array.from({ length: 8 }, (_, index) => <div className="loading-card" key={index}>
      <Block shape="tile" />
      {!pictures && <><Block shape="line" /><Block shape="short-line" /></>}
    </div>)}
  </div>;
}

export default function Loading() {
  const [, section, detail] = (usePathname() ?? '').split('/');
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
        <Cards pictures={section === 'pictures'} />
      </>}
    </div>
  </div>;
}
