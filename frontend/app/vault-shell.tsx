'use client';

import { ActionIcon, Button, Drawer, useMantineColorScheme } from '@mantine/core';
import { useLocalStorage, useMediaQuery } from '@mantine/hooks';
import { BarChart3, ChevronLeft, ChevronRight, Clapperboard, Hand, House, Image as ImageIcon, Menu, MessageSquare, Moon, Music2, Radio, Repeat, Shirt, Sun, UserRound } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { version } from '../package.json';
import { GlobalSearch } from './global-search';
import { OpenVodQueue } from './vod-queue';

type Section = keyof typeof sectionPaths;
export const sections = [{ id: 'home', label: 'Home', icon: House }, { id: 'streams', label: 'Streams', icon: Clapperboard },
  { id: 'models', label: 'Models', icon: Shirt }, { id: 'music', label: 'Music', icon: Music2 },
  { id: 'pictures', label: 'Pictures', icon: ImageIcon }, { id: 'headpat', label: 'Headpat', icon: Hand },
  { id: 'live', label: '24/7 Replay', icon: Repeat }, { id: 'stats', label: 'Statistics', icon: BarChart3 }] as const;
export const sectionPaths = { home: '/', streams: '/vods', live: '/live', models: '/models', music: '/music', pictures: '/pictures', headpat: '/headpat', stats: '/stats' };

function SidebarContents({ section, onNavigate, onThemeToggle, collapsed = false, canManageAccounts, onRecorder }: {
  section?: Section; onNavigate: () => void; onThemeToggle: () => void; collapsed?: boolean;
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
      <Button className="sidebar-theme" variant="default" fullWidth aria-label="Toggle light and dark mode"
        title={collapsed ? 'Toggle light and dark mode' : undefined} onClick={onThemeToggle}>
        <Moon className="theme-moon" size={17} aria-hidden="true" /><span className="theme-moon">Dark mode</span>
        <Sun className="theme-sun" size={17} aria-hidden="true" /><span className="theme-sun">Light mode</span>
      </Button>
      <div className="sidebar-foot">
        <strong>The Henya Vault<sup className="brand-exponent">2</sup></strong>
        <span>Version: {version}</span>
      </div>
    </div>
  </>;
}

export default function VaultShell({ children, username, canManageAccounts }: {
  children: ReactNode; username?: string; canManageAccounts: boolean;
}) {
  const route = usePathname();
  const searchQuery = useSearchParams().get('q') ?? '';
  const [, sectionName] = route.split('/');
  const section = sections.find(item => item.id === sectionName)?.id ?? (route === '/' ? 'home' : 'streams');
  const onSearch = sectionName === 'search';
  const onAdmin = sectionName === 'admin';
  const onRecorder = route === '/admin/recorder';
  const [mobile, setMobile] = useState(false);
  const smallScreen = useMediaQuery('(max-width: 680px)');
  const [collapsed, setCollapsed] = useLocalStorage({ key: 'vault-sidebar-collapsed', defaultValue: false });
  const { toggleColorScheme } = useMantineColorScheme({ keepTransitions: true });
  const chooseSection = () => setMobile(false);
  useEffect(() => setMobile(false), [route]);
  return <div className={collapsed ? 'shell sidebar-collapsed' : 'shell'}>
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
        <OpenVodQueue />
        <Button component={Link} href={username ? '/account' : '/account/login'}
          className="header-account" variant="light" radius="xl" aria-label={username ? `Account for ${username}` : 'Sign in'}
          title={username} leftSection={<UserRound size={17} aria-hidden="true" />}>
          <span className={username ? 'header-account-name' : 'header-sign-in-label'}>{username ?? 'Sign in'}</span>
        </Button>
      </div>
    </header>
    <aside className="sidebar">
      <div className="sidebar-scroll" id="vault-sidebar">
        <SidebarContents section={onSearch || onAdmin ? undefined : section} onNavigate={chooseSection}
          onThemeToggle={() => toggleColorScheme()} collapsed={collapsed} canManageAccounts={canManageAccounts} onRecorder={onRecorder} />
      </div>
      <ActionIcon className="sidebar-toggle" variant="default" radius="xl" size={30}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-controls="vault-sidebar" aria-expanded={!collapsed}
        onClick={() => setCollapsed(value => !value)}>
        {collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
      </ActionIcon>
    </aside>
    <Drawer opened={mobile && smallScreen} onClose={() => setMobile(false)} title="Navigation" size={264}>
      <div className="sidebar-drawer"><SidebarContents section={onSearch || onAdmin ? undefined : section}
        onNavigate={chooseSection} onThemeToggle={() => toggleColorScheme()} canManageAccounts={canManageAccounts} onRecorder={onRecorder} /></div>
    </Drawer>
    <main>{children}</main>
  </div>;
}
