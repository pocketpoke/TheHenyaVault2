'use client';

import { ActionIcon, Button, Drawer, useMantineColorScheme } from '@mantine/core';
import { useLocalStorage, useMediaQuery } from '@mantine/hooks';
import { BarChart3, ChevronLeft, ChevronRight, Clapperboard, Hand, House, Image as ImageIcon, Megaphone, Menu, MessageSquare, Moon, Music2, Pause, Play, Radio, Repeat, Shirt, Snowflake, Sparkles, Sun, UserRound } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { version } from '../package.json';
import { GlobalSearch } from './global-search';
import { OpenVodQueue } from './vod-queue';
import { ChristmasLights } from './christmas-lights';
import { AdminTools, type ThemePreview } from './site-notice-controls';
import { NewYearCursor } from './new-year-cursor';

type Section = keyof typeof sectionPaths;
export const sections = [{ id: 'home', label: 'Home', icon: House }, { id: 'streams', label: 'Streams', icon: Clapperboard },
  { id: 'models', label: 'Models', icon: Shirt }, { id: 'music', label: 'Music', icon: Music2 },
  { id: 'pictures', label: 'Pictures', icon: ImageIcon }, { id: 'headpat', label: 'Headpat', icon: Hand },
  { id: 'live', label: '24/7 Replay', icon: Repeat }, { id: 'stats', label: 'Statistics', icon: BarChart3 }] as const;
export const sectionPaths = { home: '/', streams: '/vods', live: '/live', models: '/models', music: '/music', pictures: '/pictures', headpat: '/headpat', stats: '/stats' };

type SeasonalControls = { name: string; icon: typeof Snowflake; enabled: boolean; toggle: () => void; staticMotion: boolean; toggleMotion: () => void };

function SidebarContents({ section, onNavigate, onThemeToggle, seasonal, collapsed = false, canManageAccounts, onRecorder }: {
  section?: Section; onNavigate: () => void; onThemeToggle: () => void; collapsed?: boolean;
  seasonal?: SeasonalControls;
  canManageAccounts?: boolean; onRecorder: boolean;
}) {
  return <>
    <nav aria-label="Archive">{sections.map(item =>
      <Fragment key={item.id}>
        <Link href={sectionPaths[item.id]} className={section === item.id ? 'active' : ''}
          aria-label={item.label} title={collapsed ? item.label : undefined}
          aria-current={section === item.id ? 'page' : undefined} onClick={onNavigate}>
          <item.icon size={19} strokeWidth={1.7} aria-hidden="true" /><span>{item.label}</span>
        </Link>
        {item.id === 'pictures' && <hr className="sidebar-nav-divider" />}
      </Fragment>)}
      <hr className="sidebar-nav-divider" />
      <a href="https://discord.gg/74mTnz7dCH" target="_blank" rel="noopener noreferrer"
        aria-label="Discord" title={collapsed ? 'Discord' : undefined} onClick={onNavigate}>
        <MessageSquare size={19} strokeWidth={1.7} aria-hidden="true" /><span>Discord</span>
      </a>
      {canManageAccounts && <>
        <hr className="sidebar-nav-divider" />
        <Link href="/admin/recorder" className={onRecorder ? 'active' : ''}
          aria-label="Live Recorder" title={collapsed ? 'Live Recorder' : undefined}
          aria-current={onRecorder ? 'page' : undefined} onClick={onNavigate}>
          <Radio size={19} strokeWidth={1.7} aria-hidden="true" /><span>Live Recorder</span>
        </Link>
      </>}
    </nav>
    <div className="sidebar-bottom">
      {seasonal && <div className="christmas-controls">
        <div className="christmas-toggle-wrap"><Button className="sidebar-theme sidebar-christmas" variant={seasonal.enabled ? 'light' : 'default'} fullWidth
          aria-label={`${seasonal.name} theme`} aria-pressed={seasonal.enabled} title={collapsed ? `${seasonal.name} theme` : undefined}
          onClick={seasonal.toggle}>
          <seasonal.icon size={17} aria-hidden="true" /><span>{seasonal.name} theme</span>
        </Button></div>
        {seasonal.enabled && <ActionIcon className="christmas-motion" variant="default"
          aria-label={`${seasonal.staticMotion ? 'Play' : 'Pause'} ${seasonal.name} animations`}
          title={`${seasonal.staticMotion ? 'Play' : 'Pause'} ${seasonal.name} animations`} onClick={seasonal.toggleMotion}>
          {seasonal.staticMotion ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
        </ActionIcon>}
      </div>}
      <Button className="sidebar-theme" variant="default" fullWidth aria-label="Toggle light and dark mode"
        title={collapsed ? 'Toggle light and dark mode' : undefined} onClick={onThemeToggle}>
        <Moon className="theme-moon" size={17} aria-hidden="true" /><span className="theme-moon">Dark mode</span>
        <Sun className="theme-sun" size={17} aria-hidden="true" /><span className="theme-sun">Light mode</span>
      </Button>
      <div className="sidebar-foot">
        <strong>The Henya Vault<sup className="brand-exponent">2</sup></strong>
        <a className="sidebar-version" href={`https://github.com/pocketpoke/TheHenyaVault2/releases/tag/v${version}`}
          target="_blank" rel="noopener noreferrer">Version: {version}</a>
      </div>
    </div>
  </>;
}

export default function VaultShell({ children, username, canManageAccounts, initialNotice }: {
  children: ReactNode; username?: string; canManageAccounts: boolean; initialNotice: string;
}) {
  const route = usePathname();
  const searchQuery = useSearchParams().get('q') ?? '';
  const [, sectionName] = route.split('/');
  const section = sections.find(item => item.id === sectionName)?.id ?? (route === '/' ? 'home' : 'streams');
  const onSearch = sectionName === 'search';
  const onAdmin = sectionName === 'admin';
  const onRecorder = route === '/admin/recorder';
  const [mobile, setMobile] = useState(false);
  const [notice, setNotice] = useState(initialNotice);
  const noticeVersion = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    async function refreshNotice() {
      const version = ++noticeVersion.current;
      try {
        const response = await fetch('/api/site-notice', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) return;
        const { message } = await response.json();
        if (!controller.signal.aborted && version === noticeVersion.current) setNotice(message);
      } catch {
        // Keep showing the last notice until the next successful refresh.
      }
    }
    if (!document.hidden) void refreshNotice();
    const timer = setInterval(() => { if (!document.hidden) void refreshNotice(); }, 30_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [route]);
  const smallScreen = useMediaQuery('(max-width: 680px)');
  const [collapsed, setCollapsed] = useLocalStorage({ key: 'vault-sidebar-collapsed', defaultValue: false });
  const [season, setSeason] = useLocalStorage<'auto' | 'on' | 'off'>({ key: 'vault-christmas-theme', defaultValue: 'auto' });
  const [snowMotion, setSnowMotion] = useLocalStorage<'auto' | 'motion' | 'static'>({ key: 'vault-christmas-motion', defaultValue: 'auto' });
  const [newYearPreference, setNewYearPreference] = useLocalStorage({ key: 'vault-new-year-theme', defaultValue: true });
  const [fireworksMotion, setFireworksMotion] = useLocalStorage<'auto' | 'motion' | 'static'>({ key: 'vault-new-year-motion', defaultValue: 'auto' });
  const [savedThemePreview, setThemePreview] = useLocalStorage<ThemePreview>({ key: 'vault-admin-theme-preview', defaultValue: 'auto' });
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const staticSnow = snowMotion === 'static' || (snowMotion === 'auto' && reduceMotion);
  const staticFireworks = fireworksMotion === 'static' || (fireworksMotion === 'auto' && reduceMotion);
  const [calendarHoliday, setHoliday] = useState<'christmas' | 'new-year'>();
  const themePreview = canManageAccounts ? savedThemePreview : 'auto';
  const holiday = themePreview === 'auto' ? calendarHoliday : themePreview;
  const christmas = holiday === 'christmas' && (themePreview === 'christmas' || season !== 'off');
  const newYear = holiday === 'new-year' && (themePreview === 'new-year' || newYearPreference);
  const seasonal: SeasonalControls | undefined = holiday === 'christmas' ? {
    name: 'Christmas', icon: Snowflake, enabled: christmas,
    toggle: () => themePreview === 'christmas' ? setThemePreview('standard') : setSeason(christmas ? 'off' : 'on'),
    staticMotion: staticSnow, toggleMotion: () => setSnowMotion(staticSnow ? 'motion' : 'static'),
  } : holiday === 'new-year' ? {
    name: 'New Year', icon: Sparkles, enabled: newYear,
    toggle: () => themePreview === 'new-year' ? setThemePreview('standard') : setNewYearPreference(!newYear),
    staticMotion: staticFireworks, toggleMotion: () => setFireworksMotion(staticFireworks ? 'motion' : 'static'),
  } : undefined;
  const { toggleColorScheme } = useMantineColorScheme({ keepTransitions: true });
  const chooseSection = () => setMobile(false);
  useEffect(() => setMobile(false), [route]);
  useEffect(() => {
    function updateHoliday() {
      const now = new Date();
      const month = now.getMonth();
      const day = now.getDate();
      setHoliday(month === 11 ? (day < 26 ? 'christmas' : 'new-year')
        : month === 0 && day <= 7 ? 'new-year' : undefined);
    }
    updateHoliday();
    const timer = setInterval(updateHoliday, 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (christmas) document.documentElement.dataset.vaultSeason = 'christmas';
    else if (newYear) document.documentElement.dataset.vaultSeason = 'new-year';
    else delete document.documentElement.dataset.vaultSeason;
    return () => { delete document.documentElement.dataset.vaultSeason; };
  }, [christmas, newYear]);
  return <div className={collapsed ? 'shell sidebar-collapsed' : 'shell'} data-christmas-motion={snowMotion}
    data-new-year-motion={staticFireworks ? 'static' : 'motion'}>
    {christmas && <div className="christmas-snowfall" aria-hidden="true">
      {Array.from({ length: 62 }, (_, index) => <i key={index} style={{
        left: `${(index * 47 + 9) % 100}%`,
        animationDelay: `-${(index * 17) % 29}s`,
        animationDuration: `${17 + (index * 11) % 15}s`,
      }} />)}
    </div>}
    {newYear && <div className="new-year-background" aria-hidden="true">
      {[[8, 18], [30, 8], [68, 17], [92, 30], [17, 64], [43, 85], [72, 58], [93, 86]].map(([left, top], index) =>
        <i key={left} style={{ left: `${left}%`, top: `${top}%`, animationDelay: `-${1.8 + index * 1.3}s` }} />)}
    </div>}
    {newYear && !staticFireworks && <NewYearCursor />}
    <header className="top">
      <div className="brand">
        <ActionIcon className="mobile-menu" variant="subtle" aria-label="Open navigation" aria-expanded={mobile && smallScreen}
          onClick={() => setMobile(true)}><Menu size={22} /></ActionIcon>
        <Link href="/" aria-label="The Henya Vault squared" onClick={chooseSection}>
          <img src={'/assets?kind=branding&path=logo.svg'} alt="" /><span className="brand-wordmark">The Henya Vault<sup className="brand-exponent">2</sup></span>
        </Link>
      </div>
      <GlobalSearch key={onSearch ? searchQuery : route} initialQuery={onSearch ? searchQuery : ''} />
      <div className="header-actions">
        {canManageAccounts && <AdminTools notice={notice} themePreview={themePreview} onThemePreview={setThemePreview} onUpdate={message => {
          noticeVersion.current++;
          setNotice(message);
        }} />}
        <OpenVodQueue />
        <Button component={Link} href={username ? '/account' : '/account/login'}
          className="header-account" variant="light" radius="xl" aria-label={username ? `Account for ${username}` : 'Sign in'}
          title={username} leftSection={<UserRound size={17} aria-hidden="true" />}>
          <span className={username ? 'header-account-name' : 'header-sign-in-label'}>{username ?? 'Sign in'}</span>
        </Button>
      </div>
      <ChristmasLights count={28} />
    </header>
    <aside className="sidebar">
      <div className="sidebar-scroll" id="vault-sidebar">
        <SidebarContents section={onSearch || onAdmin ? undefined : section} onNavigate={chooseSection}
          onThemeToggle={() => toggleColorScheme()} seasonal={seasonal}
          collapsed={collapsed} canManageAccounts={canManageAccounts} onRecorder={onRecorder} />
      </div>
      <ActionIcon className="sidebar-toggle" variant="default" radius="xl" size={30}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-controls="vault-sidebar" aria-expanded={!collapsed}
        onClick={() => setCollapsed(value => !value)}>
        {collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
      </ActionIcon>
    </aside>
    <Drawer opened={mobile && smallScreen} onClose={() => setMobile(false)} title="Navigation" size={264}>
      <div className="sidebar-drawer"><SidebarContents section={onSearch || onAdmin ? undefined : section}
        onNavigate={chooseSection} onThemeToggle={() => toggleColorScheme()} seasonal={seasonal}
        canManageAccounts={canManageAccounts} onRecorder={onRecorder} /></div>
    </Drawer>
    <main>
      <div role="status" aria-live="polite">
        {notice && <div className="site-notice"><Megaphone size={18} aria-hidden="true" /><span>{notice}</span></div>}
      </div>
      {children}
    </main>
  </div>;
}
