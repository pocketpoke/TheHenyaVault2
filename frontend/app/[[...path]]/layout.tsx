import { notFound, permanentRedirect, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { isAdministrator } from '../accounts';
import { vaultViewer } from '../vault-viewer';

export default async function VaultRouteLayout({ children, params }: {
  children: ReactNode; params: Promise<{ path?: string[] }>;
}) {
  const { path = [] } = await params;
  const [section, detail, mode] = path;
  if (section && !['vods', 'models', 'music', 'pictures', 'account', 'admin', 'headpat', 'search', 'live', 'stats'].includes(section)) notFound();
  if (section === 'account' && path.length === 2) {
    if (detail === 'admin') permanentRedirect('/admin');
    if (detail === 'recorder') permanentRedirect('/admin/recorder');
  }
  if (section === 'account' || section === 'admin') {
    if (mode || (section === 'admin' && detail && !['recorder', 'youtube'].includes(detail)) ||
      (section === 'account' && detail && !['login', 'register', 'settings'].includes(detail))) notFound();
    const viewer = await vaultViewer();
    if (!viewer && (section === 'admin' || !detail || detail === 'settings')) redirect('/account/login');
    if (section === 'admin' && !isAdministrator(viewer.username)) notFound();
    if (section === 'admin' && !detail) redirect('/admin/recorder');
    if (section === 'account' && viewer && (detail === 'login' || detail === 'register')) redirect('/account');
  }
  return children;
}
