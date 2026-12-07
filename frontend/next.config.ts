import type { NextConfig } from 'next';

const config: NextConfig = {
  devIndicators: false,
  serverExternalPackages: ['@ffmpeg-installer/ffmpeg'],
  turbopack: { root: process.cwd() },
  outputFileTracingExcludes: { '/*': ['.account-data/**/*', '.headpat-data/**/*'] },
  outputFileTracingIncludes: { '/api/pet/*': ['./headpat/*.py', './headpat/*.sql'] },
  images: { localPatterns: [{ pathname: '/picture-image' }] },
  async rewrites() {
    return { beforeFiles: [{ source: '/karaoke-preview/:filename', destination: '/api/karaoke-preview/:filename' }] };
  },
  async redirects() {
    return [
      { source: '/streams/:path*', destination: '/vods/:path*', permanent: true },
      { source: '/random', destination: '/pictures', permanent: true },
    ];
  },
};
export default config;
