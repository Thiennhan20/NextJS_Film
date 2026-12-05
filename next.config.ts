import { execSync } from 'child_process';
import type { NextConfig } from "next";
import createNextIntlPlugin from 'next-intl/plugin';
import path from 'path';

const withNextIntl = createNextIntlPlugin();

function readGitMetadata(command: string): string {
  try {
    return execSync(command, {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    })
      .toString()
      .trim();
  } catch {
    return '';
  }
}

const resolvedCommitSha =
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ||
  process.env.NEXT_PUBLIC_APP_VERSION_HASH ||
  readGitMetadata('git rev-parse HEAD') ||
  'dev';

const resolvedCommitMessage =
  process.env.VERCEL_GIT_COMMIT_MESSAGE ||
  process.env.APP_VERSION_MESSAGE ||
  readGitMetadata('git log -1 --pretty=%s') ||
  '';

const resolvedCommitDate =
  process.env.VERCEL_DEPLOYMENT_CREATED_AT ||
  process.env.VERCEL_GIT_COMMIT_DATE ||
  process.env.BUILD_TIME ||
  process.env.APP_VERSION_UPDATED_AT ||
  readGitMetadata('git log -1 --pretty=%cI') ||
  new Date().toISOString();

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_APP_VERSION_HASH: resolvedCommitSha,
    APP_VERSION_HASH: resolvedCommitSha,
    APP_VERSION_MESSAGE: resolvedCommitMessage,
    APP_VERSION_UPDATED_AT: resolvedCommitDate,
  },
  outputFileTracingRoot: path.join(__dirname),
  images: {
    // Disable Next.js Image Optimization to avoid Vercel image transformation usage
    unoptimized: true,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'picsum.photos',
      },
      {
        protocol: 'https',
        hostname: 'randomuser.me',
      },
      {
        protocol: 'https',
        hostname: 'image.tmdb.org',
      },
      {
        protocol: 'https',
        hostname: 'phimimg.com',
      },
      {
        protocol: 'https',
        hostname: 'phimapi.com',
      },
      {
        protocol: 'https',
        hostname: 'pub-1467e531e309456995512f4ba47320c6.r2.dev',
      },
    ],
    localPatterns: [
      {
        pathname: '/api/**',
        search: '*',
      },
    ],
  },
  experimental: {
    // Enable optimizations for better performance
    optimizePackageImports: [
      'framer-motion',
      '@heroicons/react'
    ],
    // Enable modern bundling
    esmExternals: true,
  },
  // Enable SWC minification for better performance

  // Compiler optimizations
  compiler: {
    // Remove console logs in production
    removeConsole: process.env.NODE_ENV === 'production',
  },
  // Add headers for better performance
  async headers() {
    const isProduction = process.env.NODE_ENV === 'production';
    return [
      ...(isProduction
        ? [
            {
              // Static assets (JS, CSS) - chỉ cache immutable ở production (có content hash)
              // Dev mode (--turbopack) dùng tên chunk theo entrypoint nên không được cache immutable
              source: '/_next/static/(.*)',
              headers: [
                {
                  key: 'Cache-Control',
                  value: 'public, max-age=31536000, immutable',
                },
              ],
            },
          ]
        : []),
      {
        // Images và assets trong public folder - cache vừa phải
        // Tách thành nhiều routes vì Next.js không cho phép capturing groups
        source: '/:path*\\.jpg',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, s-maxage=86400',
          },
        ],
      },
      {
        source: '/:path*\\.jpeg',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, s-maxage=86400',
          },
        ],
      },
      {
        source: '/:path*\\.png',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, s-maxage=86400',
          },
        ],
      },
      {
        source: '/:path*\\.gif',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, s-maxage=86400',
          },
        ],
      },
      {
        source: '/:path*\\.svg',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, s-maxage=86400',
          },
        ],
      },
      {
        source: '/:path*\\.webp',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, s-maxage=86400',
          },
        ],
      },
      {
        source: '/:path*\\.ico',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, s-maxage=86400',
          },
        ],
      },
      {
        source: '/:path*\\.woff',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, s-maxage=86400',
          },
        ],
      },
      {
        source: '/:path*\\.woff2',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, s-maxage=86400',
          },
        ],
      },
      {
        source: '/:path*\\.ttf',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, s-maxage=86400',
          },
        ],
      },
      {
        source: '/:path*\\.eot',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, s-maxage=86400',
          },
        ],
      },
      {
        // HTML pages - cho phép Vercel CDN cache với stale-while-revalidate
        // Deploy mới sẽ tự động xóa cache cũ (Vercel Instant Purge)
        source: '/(.*)',
        headers: [
          {
            key: 'X-Font-Loading',
            value: 'swap',
          },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        // destination: 'https://server-nextjs-firm.onrender.com/api/:path*', // Old US Oregon
        destination: 'https://server-nextjs-film.onrender.com/api/:path*', // New Singapore
      },
    ];
  },
};

export default withNextIntl(nextConfig);