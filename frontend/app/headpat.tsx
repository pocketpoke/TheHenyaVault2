'use client';

import { ChristmasLights } from './christmas-lights';

import { Alert, Badge, Button, Group, Loader, SegmentedControl, TextInput } from '@mantine/core';
import { Check, Heart, KeyRound, LockKeyhole, ShoppingCart } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';

type Upgrade = { id: string; name: string; rate: number };
type Special = { id: string; name: string; description: string; tier: number; threshold: number; cost: number; unlocked: boolean; purchased: boolean };
type Glove = { id: string; name: string; click_power: number; clicks: number; cost: number; purchased: boolean };
type Leader = { rank: number; name: string; iq: number; hps: number; manual_clicks: number };
type PetState = {
  iq: number; hps: number; click_power: number; manual_clicks: number; global_total: number; account_linked: boolean;
  production: Upgrade[]; owned: Record<string, number>; costs: Record<string, number>; specials: Record<string, Special[]>;
  gloves: { current_name: string; tiers: Glove[] }; leaderboard: Leader[]; events: string[];
};

const number = new Intl.NumberFormat('en-US');
const format = (value: number) => number.format(value);
const artwork = '/assets?kind=branding&path=';
const MAX_ESTIMATE_SECONDS = 300;

async function petRequest<T>(action: string, data?: object): Promise<T> {
  const response = await fetch('/api/pet/' + action, data ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  } : undefined);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Headpat is temporarily unavailable.');
  return body;
}

export function Headpat() {
  const [state, setState] = useState<PetState | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [code, setCode] = useState('');
  const [pats, setPats] = useState(false);
  const [pending, setPending] = useState(false);
  const [pendingPowers, setPendingPowers] = useState<number[]>([]);
  const [estimateSeconds, setEstimateSeconds] = useState(0);
  const [sort, setSort] = useState<'hps' | 'iq' | 'manual_clicks'>('hps');
  const busy = useRef(false);
  const queued = useRef(0);
  const live = useRef(true);
  const verifiedAt = useRef(0);
  const patTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function update(patch: Partial<PetState>) {
    if (patch.iq !== undefined) {
      verifiedAt.current = performance.now();
      setEstimateSeconds(0);
    }
    setState(previous => previous ? { ...previous, ...patch } : patch as PetState);
    if (patch.events?.length) setNotice(patch.events.join(' · '));
  }

  async function drainPats() {
    if (busy.current || !live.current || queued.current === 0) return;
    busy.current = true;
    setPending(true);
    try {
      while (queued.current > 0 && live.current) {
        queued.current--;
        const result = await petRequest<Partial<PetState>>('headpat', {});
        if (live.current) {
          update(result);
          setPendingPowers(powers => powers.slice(1));
        }
      }
    } catch (failure) {
      queued.current = 0;
      if (live.current) {
        setPendingPowers([]);
        setError(failure instanceof Error ? failure.message : 'Couldn’t give a headpat.');
      }
    } finally {
      busy.current = false;
      if (live.current) setPending(false);
    }
  }

  useEffect(() => {
    live.current = true;
    async function refresh() {
      if (busy.current) return;
      busy.current = true;
      try {
        const result = await petRequest<PetState>('state');
        if (live.current) update(result);
      } catch (failure) {
        if (live.current) setError(failure instanceof Error ? failure.message : 'Couldn’t load Headpat.');
      } finally {
        busy.current = false;
        if (live.current) void drainPats();
      }
    }
    void refresh();
    const poll = window.setInterval(refresh, 5000);
    const estimate = window.setInterval(() => {
      if (verifiedAt.current) {
        setEstimateSeconds(Math.min(MAX_ESTIMATE_SECONDS, (performance.now() - verifiedAt.current) / 1000));
      }
    }, 1000);
    return () => {
      live.current = false;
      queued.current = 0;
      window.clearInterval(poll);
      window.clearInterval(estimate);
      clearTimeout(patTimer.current);
    };
  }, []);

  function givePat() {
    if (!state || queued.current >= 20) return;
    setError('');
    setPats(true);
    clearTimeout(patTimer.current);
    patTimer.current = setTimeout(() => setPats(false), 450);
    queued.current++;
    setPendingPowers(powers => [...powers, state.click_power]);
    void drainPats();
  }

  async function act(action: 'purchase' | 'recovery-code' | 'recover', data: object, form?: HTMLFormElement) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      if (action === 'recovery-code') setCode((await petRequest<{ code: string }>(action, data)).code);
      else {
        update(await petRequest<Partial<PetState>>(action, data));
        if (action === 'recover') {
          form?.reset();
          setCode('');
          setNotice('Progress restored.');
        }
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Please try again.');
    } finally {
      busy.current = false;
      setPending(false);
      void drainPats();
    }
  }

  function recover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    void act('recover', { code: new FormData(form).get('code') }, form);
  }

  function buy(id: string, cost: number, locked = false, owned = false) {
    if (owned || locked) return <span className="headpat-purchase-status">
      {owned ? <Check size={14} aria-hidden="true" /> : <LockKeyhole size={14} aria-hidden="true" />}
      {owned ? 'Owned' : 'Locked'}
    </span>;
    return <Button className="headpat-purchase" variant="filled" size="sm" leftSection={<ShoppingCart size={15} aria-hidden="true" />}
      disabled={pending || !state || state.iq < cost}
      onClick={() => act('purchase', { upgrade_id: id })}>Buy · {format(cost)} IQ</Button>;
  }

  const leaders = state?.leaderboard.toSorted((a, b) => b[sort] - a[sort] || a.rank - b.rank) ?? [];
  const estimatedGain = Math.floor((state?.hps ?? 0) * estimateSeconds)
    + pendingPowers.reduce((sum, power) => sum + power, 0);
  return <div className="headpat-page">
    <header className="catalog-page-heading headpat-heading">
      <div><h1>Headpat</h1><p className="muted">Give Henya headpats to earn IQ.</p></div>
      {state && <Badge variant="light" size="lg" leftSection={<Heart size={14} />}>{format(state.global_total + estimatedGain)} global headpats</Badge>}
    </header>
    {error && <Alert color="red" role="alert">{error}</Alert>}
    {!state ? <div className="headpat-loading">{!error && <Loader aria-label="Loading Headpat" />}</div> : <>
      <div className="headpat-layout">
        <div className="headpat-game headpat-panel">
          <div className="headpat-score"><span>Your IQ</span><strong>{format(state.iq + estimatedGain)}</strong></div>
          <Group className="headpat-metrics" justify="center" gap={8}>
            <Badge variant="light">{format(state.hps)} headpats / second</Badge>
            <Badge variant="light">+{format(state.click_power)} IQ / click</Badge>
            <Badge variant="light">{format(state.manual_clicks + pendingPowers.length)} lifetime clicks</Badge>
          </Group>
          <button className="headpat-target" type="button" aria-label="Give Henya a headpat" onClick={givePat}>
            <ChristmasLights count={12} />
            <img src={artwork + 'henya-pet-default.png'} alt="" draggable="false" />
            {pats && <img src={artwork + 'henya-petpet.gif'} alt="" draggable="false" className="headpat-animated" />}
          </button>
          <p className="headpat-hint" role="status">{notice || `Click Henya for +${state.click_power} IQ`}</p>
          <div className="headpat-subsection">
            <Group justify="space-between"><h2>Glove progression</h2><Badge variant="light">{state.gloves.current_name}</Badge></Group>
            {state.gloves.tiers.slice(1).map((item, index) => <div className="headpat-row" key={item.id}>
              <div><strong>{item.name}</strong><small>+{item.click_power} IQ / click · {format(item.clicks)} lifetime clicks</small></div>
              {buy(item.id, item.cost, state.manual_clicks < item.clicks || !state.gloves.tiers[index].purchased, item.purchased)}
            </div>)}
          </div>
        </div>
        <section className="headpat-panel headpat-research" aria-labelledby="headpat-research-title">
          <h2 id="headpat-research-title">Research upgrades</h2>
          {state.production.map(item => <div className="headpat-upgrade" key={item.id}>
            <div className="headpat-row"><div><strong>{item.name}</strong><small>+{item.rate} headpats / second · {format(state.owned[item.id])} owned</small></div>
              {buy(item.id, state.costs[item.id])}</div>
            <details><summary>Specializations</summary>
              {state.specials[item.id].map(special => <div className="headpat-row" key={special.id}>
                <div><strong>{special.name}</strong><small>{special.description}</small>
                  {!special.unlocked && !special.purchased && <small>Tier {special.tier} · Requires {special.threshold} owned</small>}</div>
                {buy(special.id, special.cost, !special.unlocked, special.purchased)}
              </div>)}
            </details>
          </div>)}
          <div className="headpat-subsection headpat-save">
            <h2>Save progress</h2>
            <p className="muted">{state.account_linked ? 'Progress is linked to your account.' : 'Progress is saved in this browser. Sign in to keep it on your account.'}</p>
            {!state.account_linked && <Group gap={8}>
              <Button component={Link} href="/account/login?next=%2Fheadpat" prefetch={false} variant="default">Sign in</Button>
              <Button component={Link} href="/account/register?next=%2Fheadpat" prefetch={false} variant="default">Create account</Button>
              <Button variant="light" disabled={pending} leftSection={<KeyRound size={16} />} onClick={() => act('recovery-code', {})}>Get recovery code</Button>
            </Group>}
            {code && <Alert variant="light" title="Single-use recovery code"><code>{code}</code></Alert>}
            <form method="post" action="/api/pet/recover" onSubmit={recover} className="headpat-recover">
              <TextInput name="code" aria-label="Recovery code" placeholder="Recovery code" autoComplete="off" required maxLength={100} />
              <Button variant="default" type="submit" disabled={pending}>Restore</Button>
            </form>
          </div>
        </section>
      </div>
      <section className="headpat-panel headpat-leaders" aria-labelledby="headpat-leaders-title">
        <Group justify="space-between"><h2 id="headpat-leaders-title">Headpat leaders</h2>
          <SegmentedControl aria-label="Leaderboard sort" value={sort}
            onChange={value => setSort(value as typeof sort)} data={[{ label: 'HPS', value: 'hps' }, { label: 'IQ', value: 'iq' }, { label: 'Clicks', value: 'manual_clicks' }]} />
        </Group>
        {leaders.length > 0 ? <ol>{leaders.map(item => <li key={item.rank}>
          <strong>{item.name}</strong><span>{format(item.hps)} HPS · {format(item.iq)} IQ · {format(item.manual_clicks)} clicks</span>
        </li>)}</ol> : <p className="muted">No active passive contributors yet.</p>}
      </section>
    </>}
  </div>;
}
