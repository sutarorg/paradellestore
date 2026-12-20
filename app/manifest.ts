import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'PARADELLE',
    short_name: 'PARADELLE',
    description:
      "Discover women's kurtis at Paradelle. Explore stylish Anarkali, cotton, rayon, straight and long kurtis.",
    start_url: '/',
    display: 'standalone',
    background_color: '#f6f0e9',
    theme_color: '#49372f',
    icons: [
      { src: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { src: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { src: '/android-chrome-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: '/android-chrome-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
    ],
    categories: ['shopping', 'fashion', 'lifestyle'],
    lang: 'en-IN',
    dir: 'ltr',
  };
}
