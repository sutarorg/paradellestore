import type { ReactNode } from 'react';
import type { Viewport } from 'next';
import localFont from 'next/font/local';
import { pageMeta, seoData, site, siteName } from '@/lib/seo';
import './globals.css';
const serif = localFont({
  src: [
    {
      path: '../node_modules/@fontsource-variable/cormorant-garamond/files/cormorant-garamond-latin-wght-normal.woff2',
      style: 'normal',
      weight: '300 700',
    },
    {
      path: '../node_modules/@fontsource-variable/cormorant-garamond/files/cormorant-garamond-latin-wght-italic.woff2',
      style: 'italic',
      weight: '300 700',
    },
  ],
  variable: '--editorial',
  display: 'swap',
  preload: true,
  fallback: ['Georgia'],
});
const sans = localFont({
  src: '../node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2',
  variable: '--sans',
  weight: '100 1000',
  display: 'swap',
  preload: true,
  fallback: ['Arial'],
});
const home = seoData['/'];
export const metadata = pageMeta(home.title, home.description, '/', home.keywords);
export const viewport: Viewport = { themeColor: '#49372f', width: 'device-width', initialScale: 1 };
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-IN" className={`${serif.variable} ${sans.variable}`}>
      <body id="top">
        {children}
        {/* Google Search site name + favicon: WebSite with name PARADELLE */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'WebSite',
              name: siteName,
              alternateName: siteName,
              url: site,
            }),
          }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'Organization',
              name: siteName,
              url: site,
              logo: `${site}/android-chrome-512x512.png`,
            }),
          }}
        />
      </body>
    </html>
  );
}
