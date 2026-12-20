import type { MetadataRoute } from 'next';
import { sitemapRecords } from '@/lib/gateway';
import { publicPages, categories, categoryHref } from '@/lib/content';
import { site } from '@/lib/seo';
export const dynamic = 'force-dynamic';

type ProductEntry = { slug: string; category: string; updated_at?: string | Date; published_at?: string | Date; image?: string | null };

// Sitemap priorities tuned for Google crawling: homepage highest, PLP/product high, editorial mid, policies low.
const STATIC_META: Record<string, { priority: number; changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'] }> = {
  '/': { priority: 1, changeFrequency: 'daily' },
  '/kurtis': { priority: 0.9, changeFrequency: 'daily' },
  '/about': { priority: 0.6, changeFrequency: 'monthly' },
  '/contact': { priority: 0.5, changeFrequency: 'monthly' },
  '/track-order': { priority: 0.5, changeFrequency: 'monthly' },
  '/shipping-policy': { priority: 0.3, changeFrequency: 'monthly' },
  '/returns-refunds': { priority: 0.3, changeFrequency: 'monthly' },
  '/privacy-policy': { priority: 0.3, changeFrequency: 'monthly' },
  '/terms': { priority: 0.3, changeFrequency: 'monthly' },
};

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const products = (await sitemapRecords()) as ProductEntry[];
  const now = new Date();

  const staticEntries: MetadataRoute.Sitemap = publicPages.map((p) => {
    const meta = STATIC_META[p] ?? { priority: 0.5, changeFrequency: 'monthly' as const };
    return {
      url: new URL(p, site).href,
      lastModified: now,
      changeFrequency: meta.changeFrequency,
      priority: meta.priority,
    };
  });

  // Include every public category PLP (shop requires crawl of all filter URLs, even when empty)
  const categoryEntries: MetadataRoute.Sitemap = categories
    .filter((c) => c.slug !== 'all')
    .map((c) => ({
      url: new URL(categoryHref(c.slug), site).href,
      lastModified: now,
      changeFrequency: 'weekly' as const,
      priority: 0.7,
    }));

  const productEntries: MetadataRoute.Sitemap = products.map((p) => {
    const last = p.updated_at ? new Date(p.updated_at as string) : p.published_at ? new Date(p.published_at as string) : now;
    const img = p.image ? new URL(p.image, site).href : undefined;
    return {
      url: new URL(`/kurtis/${p.slug}`, site).href,
      lastModified: last,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
      ...(img ? { images: [img] } : {}),
    };
  });

  return [...staticEntries, ...categoryEntries, ...productEntries];
}
