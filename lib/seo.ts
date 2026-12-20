import type { Metadata } from 'next';

export const site = process.env.SITE_ORIGIN || 'https://paradelle.store';
export const siteName = 'PARADELLE';

// Central SEO map — single source of truth for every public URL
// Spec requires exact title/description/keywords; favicon visibility + siteName PARADELLE handled via manifest/icons + WebSite JSON-LD
export const seoData: Record<string, { title: string; description: string; keywords: string[] }> = {
  '/': {
    title: "Buy Women's Kurtis Online in India | Paradelle",
    description:
      'Discover women\u2019s kurtis at Paradelle. Explore stylish Anarkali, cotton, rayon, straight and long kurtis, and find your next everyday or occasion-ready look.',
    keywords: [
      'buy kurtis online',
      "women's kurtis online India",
      'kurtis for women',
      'ladies kurtis',
      'Anarkali kurtis',
      'cotton kurtis',
      'rayon kurtis',
      'straight kurtis',
      'Paradelle',
    ],
  },
  '/kurtis': {
    title: "Shop Women's Kurtis Online in India | Paradelle",
    description:
      'Explore women\u2019s kurtis at Paradelle. Browse Anarkali, rayon, cotton, straight and long kurti styles, and discover outfits for everyday wear and special occasions.',
    keywords: [
      "women's kurtis online",
      'kurtis online India',
      'kurti collection',
      'ladies kurti online',
      'Indian kurtis',
      'Anarkali kurti',
      'rayon kurti',
      'cotton kurti',
      'straight kurti',
    ],
  },
  '/about': {
    title: "About Paradelle | Women's Kurti Brand in India",
    description:
      'Get to know Paradelle, an online destination for women\u2019s kurtis in India. Discover our focus on kurti styles, thoughtful shopping and a simple online experience.',
    keywords: [
      'about Paradelle',
      'Paradelle kurtis',
      "women's kurti brand India",
      'Indian kurti store',
      'online kurti shopping',
    ],
  },
  '/contact': {
    title: 'Contact Paradelle | Customer Support India',
    description:
      'Need help with your Kurti order or shopping experience? Contact Paradelle for assistance with products, orders, payments, delivery and other enquiries.',
    keywords: [
      'contact Paradelle',
      'Paradelle customer support',
      'kurti order help',
      'online shopping support India',
      'Kurti store contact',
    ],
  },
  '/track-order': {
    title: 'Track Your Order Online | Paradelle India',
    description:
      'Check the status of your Paradelle order online. Find updates about your Kurti purchase, order processing and delivery using your order details.',
    keywords: [
      'track Paradelle order',
      'track kurti order',
      'order tracking India',
      'check order status',
      'Paradelle delivery tracking',
    ],
  },
  '/shipping-policy': {
    title: 'Shipping & Delivery Policy | Paradelle India',
    description:
      'Read the Paradelle shipping policy for information about order processing, shipping, delivery updates and other important details for online Kurti purchases in India.',
    keywords: [
      'Paradelle shipping policy',
      'kurti delivery India',
      'shipping information',
      'order processing policy',
      'online shopping delivery policy',
    ],
  },
  '/returns-refunds': {
    title: 'Returns & Refunds Policy | Paradelle India',
    description:
      "Learn about Paradelle\u2019s returns and refunds policy, including applicable conditions, how to request assistance and important information about eligible orders.",
    keywords: [
      'Paradelle return policy',
      'kurti returns India',
      'refunds policy',
      'online shopping refunds',
      'return and refund information',
    ],
  },
  '/privacy-policy': {
    title: 'Privacy Policy | Paradelle Online Store India',
    description:
      "Read Paradelle\u2019s privacy policy to understand how personal information is collected, used, protected and handled when you browse or shop on our website.",
    keywords: [
      'Paradelle privacy policy',
      'online store privacy',
      'customer data privacy India',
      'personal information policy',
      'website privacy policy',
    ],
  },
  '/terms': {
    title: 'Terms & Conditions | Paradelle India',
    description:
      "Review Paradelle\u2019s terms and conditions covering website usage, product purchases, orders, payments, pricing and other important information for online shoppers.",
    keywords: [
      'Paradelle terms and conditions',
      'online shopping terms India',
      'website terms of use',
      'kurti purchase terms',
      'store policies',
    ],
  },
  '/kurtis?category=anarkali': {
    title: 'Anarkali Kurtis for Women Online in India | Paradelle',
    description:
      'Explore Anarkali kurtis for women at Paradelle. Discover graceful flared silhouettes and stylish Indian kurti designs for festive, casual and special occasions.',
    keywords: [
      'Anarkali kurtis',
      'Anarkali kurti for women',
      'Anarkali kurti online India',
      'flared kurtis',
      "women's Anarkali suits",
      'Indian Anarkali kurtis',
    ],
  },
  '/kurtis?category=rayon': {
    title: 'Rayon Kurtis for Women Online in India | Paradelle',
    description:
      'Discover rayon kurtis for women at Paradelle. Explore versatile rayon kurti styles for everyday outfits, casual outings and comfortable everyday dressing.',
    keywords: [
      'rayon kurtis',
      'rayon kurti for women',
      'rayon kurtis online India',
      'ladies rayon kurti',
      'rayon kurti designs',
      "women's rayon kurtis",
    ],
  },
  '/kurtis?category=cotton': {
    title: 'Cotton Kurtis for Women Online in India | Paradelle',
    description:
      'Shop cotton kurtis for women at Paradelle. Explore versatile cotton kurti styles for everyday wear, casual outings and a range of Indian looks.',
    keywords: [
      'cotton kurtis',
      'cotton kurti for women',
      'cotton kurtis online India',
      'ladies cotton kurti',
      'daily wear cotton kurtis',
      'Indian cotton kurtis',
    ],
  },
  '/kurtis?category=straight': {
    title: 'Straight Kurtis for Women Online in India | Paradelle',
    description:
      'Explore straight kurtis for women at Paradelle. Discover clean, versatile silhouettes for everyday styling, workwear-inspired outfits and casual occasions.',
    keywords: [
      'straight kurtis',
      'straight kurti for women',
      'straight cut kurtis online',
      'straight kurti India',
      "women's straight kurtis",
      'daily wear straight kurtis',
    ],
  },
  '/kurtis?category=long': {
    title: 'Long Kurtis for Women Online in India | Paradelle',
    description:
      'Discover long kurtis for women at Paradelle. Browse versatile long kurti styles for everyday outfits, casual occasions and elegant Indian dressing.',
    keywords: [
      'long kurtis',
      'long kurti for women',
      'long kurtis online India',
      'ladies long kurtis',
      'long kurti designs',
      'Indian long kurtis',
    ],
  },
};

export function pageMeta(
  title: string,
  description: string,
  path: string,
  keywordsOrNoindex?: string[] | boolean,
  noindexOrImage?: boolean | string,
  imageParam = '/editorial/courtyard.webp',
): Metadata {
  // Back-compat: legacy calls were pageMeta(title, desc, path, noindex, image)
  // New calls are pageMeta(title, desc, path, keywords, noindex, image)
  let keywords: string[] | undefined;
  let noindex = false;
  let image = '/editorial/courtyard.webp';
  if (Array.isArray(keywordsOrNoindex)) {
    keywords = keywordsOrNoindex;
    if (typeof noindexOrImage === 'boolean') noindex = noindexOrImage;
    else if (typeof noindexOrImage === 'string') image = noindexOrImage;
    if (arguments.length === 6 && typeof imageParam === 'string') image = imageParam;
  } else if (typeof keywordsOrNoindex === 'boolean') {
    noindex = keywordsOrNoindex;
    if (typeof noindexOrImage === 'string') image = noindexOrImage;
  } else {
    if (typeof noindexOrImage === 'boolean') noindex = noindexOrImage;
    else if (typeof noindexOrImage === 'string') image = noindexOrImage;
  }
  // If title already contains " | " we treat it as final (spec titles already include " | Paradelle"),
  // otherwise append siteName for product/detail pages
  const finalTitle = title.includes(' | ') ? title : `${title} | ${siteName}`;
  const ogImage = image.startsWith('http') ? image : new URL(image, site).href;

  return {
    metadataBase: new URL(site),
    title: finalTitle,
    description,
    ...(keywords?.length ? { keywords } : {}),
    alternates: { canonical: path },
    applicationName: siteName,
    appleWebApp: { capable: true, title: siteName, statusBarStyle: 'default' },
    formatDetection: { telephone: false, email: false, address: false },
    // favicon + icons: visible in every browser/device + Google Search
    // Next will also pick up app/favicon.ico, app/icon.png, app/apple-icon.png
    icons: {
      icon: [
        { url: '/favicon.ico', sizes: '48x48' },
        { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
        { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
        { url: '/android-chrome-192x192.png', sizes: '192x192', type: 'image/png' },
        { url: '/android-chrome-512x512.png', sizes: '512x512', type: 'image/png' },
      ],
      apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
      shortcut: ['/favicon.ico'],
    },
    manifest: '/manifest.webmanifest',
    robots:
      noindex || process.env.VERCEL_ENV === 'preview'
        ? { index: false, follow: false }
        : { index: true, follow: true },
    openGraph: {
      type: 'website',
      siteName,
      locale: 'en_IN',
      url: path,
      title: finalTitle,
      description,
      images: [{ url: ogImage, alt: title }],
    },
    twitter: { card: 'summary_large_image', title: finalTitle, description, images: [ogImage] },
    other: {
      // Explicit site name for Google Search siteName (JSON-LD also in layout)
      'application-name': siteName,
    },
  };
}
