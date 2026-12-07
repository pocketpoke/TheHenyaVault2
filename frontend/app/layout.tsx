import '@mantine/core/styles.css';
import './vault.css';
import './models.css';
import { ColorSchemeScript, MantineProvider, createTheme, mantineHtmlProps } from '@mantine/core';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { VodQueueProvider } from './vod-queue';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.VAULT_ORIGIN || 'http://127.0.0.1:3048'),
  title: 'The Henya Vault²',
  description: 'Browse Henya’s streams, models, and music.',
  icons: '/assets?kind=branding&path=logo.svg',
};

export const viewport: Viewport = { themeColor: '#7650cb' };

const theme = createTheme({
  fontFamily: 'Inter, Segoe UI, sans-serif',
  headings: { fontFamily: 'Inter, Segoe UI, sans-serif' },
  primaryColor: 'violet',
  defaultRadius: 'md',
});

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" {...mantineHtmlProps}>
      <head><ColorSchemeScript defaultColorScheme="dark" /></head>
      <body><MantineProvider theme={theme} defaultColorScheme="dark"><VodQueueProvider>{children}</VodQueueProvider></MantineProvider></body>
    </html>
  );
}
