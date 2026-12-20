import type { NextConfig } from 'next';

const host = process.env.PRODUCT_IMAGE_HOST;
const r2Public = process.env.R2_PUBLIC_DOMAIN;
const r2Account = process.env.R2_ACCOUNT_ID;
const r2Host = r2Account ? `${r2Account}.r2.cloudflarestorage.com` : undefined;
const previewHost = process.env.E2B_SANDBOX_ID ? `3000-${process.env.E2B_SANDBOX_ID}.e2b.app` : undefined;
const remotePatterns = [
  ...(host ? [{ protocol: 'https' as const, hostname: host, pathname: '/**' }] : []),
  ...(r2Public ? [{ protocol: 'https' as const, hostname: r2Public, pathname: '/**' }] : []),
  ...(r2Host ? [{ protocol: 'https' as const, hostname: r2Host, pathname: '/**' }] : []),
];
const config: NextConfig = {
  allowedDevOrigins: ['*.e2b.app'],
  devIndicators: false,
  poweredByHeader: false,
  compress: true,
  experimental: {
    cpus: 2,
    optimizePackageImports: ['lucide-react', '@aws-sdk/client-s3', 'zod', '@supabase/supabase-js'],
    staleTimes: { dynamic: 30, static: 180 },
    serverActions: { bodySizeLimit: '6mb', allowedOrigins: previewHost ? [previewHost] : [] },
  },
  images: {
    remotePatterns,
    deviceSizes: [360, 430, 640, 768, 1024, 1280, 1536, 1920],
    imageSizes: [64, 96, 128, 192, 256, 384],
    formats: ['image/webp'],
    minimumCacheTTL: 60 * 60 * 24 * 30,
    qualities: [75, 85, 90],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Referrer-Policy', value: 'same-origin' },
          {
            key: 'Content-Security-Policy',
            value:
              "object-src 'none'; base-uri 'self'; form-action 'self' https://api.razorpay.com https://checkout.razorpay.com" +
              (process.env.VERCEL_ENV === 'production' ? "; frame-ancestors 'self'" : ''),
          },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        source: '/_next/static/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/editorial/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/api/media/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, immutable' }],
      },
      {
        source: '/admin/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Cache-Control', value: 'private, no-store' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        source: '/order-success',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
    ];
  },
};
export default config;
