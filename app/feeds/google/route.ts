import { site } from '@/lib/seo';
import { tx } from '@/lib/server/base';

export const dynamic = 'force-dynamic';
export const revalidate = 3600;

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Google product category mapping for Kurtis (Apparel & Accessories > Clothing > Dresses)
// See https://support.google.com/merchants/answer/6324436
const GOOGLE_CATEGORY_BY_SLUG: Record<string, string> = {
  anarkali: 'Apparel & Accessories > Clothing > Dresses',
  rayon: 'Apparel & Accessories > Clothing > Dresses',
  cotton: 'Apparel & Accessories > Clothing > Dresses',
  straight: 'Apparel & Accessories > Clothing > Dresses',
  long: 'Apparel & Accessories > Clothing > Dresses',
  other: 'Apparel & Accessories > Clothing',
};

export async function GET() {
  const base = site.replace(/\/$/, '');
  // Fetch published products with image, stock, price, category
  const rows = await tx(async (s) => {
    return s`
      select
        p.id,
        p.slug,
        p.title,
        p.description,
        p.selling_price,
        p.compare_at_price,
        p.category,
        p.colour,
        p.fabric,
        p.sku,
        p.updated_at,
        (select '/api/media/'||asset_id from shop.product_images where product_id=p.id and image_order=0) as image,
        (select jsonb_agg('/api/media/'||asset_id order by image_order) from shop.product_images where product_id=p.id) as all_images,
        coalesce((select sum(stock_quantity) from shop.product_variants where product_id=p.id and is_available),0)::int as total_stock,
        exists(select 1 from shop.product_variants where product_id=p.id and is_available and stock_quantity>0) as in_stock
      from shop.products p
      where p.status='published'
      order by p.slug
    `;
  });

  const itemsXml = (rows as unknown as {
    id: string;
    slug: string;
    title: string;
    description: string;
    selling_price: number;
    compare_at_price: number | null;
    category: string;
    colour: string;
    fabric: string;
    sku: string | null;
    updated_at: Date;
    image: string | null;
    all_images: string[] | null;
    total_stock: number;
    in_stock: boolean;
  }[])
    .map((p) => {
      const link = `${base}/kurtis/${p.slug}`;
      const imageLink = p.image ? `${base}${p.image}` : `${base}/editorial/courtyard.webp`;
      const additional = (p.all_images || []).slice(1, 11).map((src) => `${base}${src}`);
      const price = (p.selling_price / 100).toFixed(2) + ' INR';
      const availability = p.in_stock ? 'in_stock' : 'out_of_stock';
      const condition = 'new';
      const brand = 'PARADELLE';
      const googleCategory = GOOGLE_CATEGORY_BY_SLUG[p.category] || 'Apparel & Accessories > Clothing > Dresses';
      const productType = `Kurtis > ${p.category}`;
      const id = escapeXml(p.id);
      const title = escapeXml(p.title.slice(0, 150));
      const desc = escapeXml(p.description.slice(0, 5000) || p.title);
      const slug = escapeXml(p.slug);
      const sku = escapeXml(p.sku || p.id);
      const colour = escapeXml(p.colour || '');
      const material = escapeXml(p.fabric || '');
      const salePrice = p.compare_at_price && p.compare_at_price > p.selling_price ? `    <g:sale_price>${(p.selling_price / 100).toFixed(2)} INR</g:sale_price>\n    <g:price>${(p.compare_at_price / 100).toFixed(2)} INR</g:price>\n` : `    <g:price>${price}</g:price>\n`;
      return `  <item>
    <g:id>${id}</g:id>
    <g:title>${title}</g:title>
    <g:description>${desc}</g:description>
    <g:link>${escapeXml(link)}</g:link>
    <g:image_link>${escapeXml(imageLink)}</g:image_link>
${additional.map((a) => `    <g:additional_image_link>${escapeXml(a)}</g:additional_image_link>`).join('\n')}
${salePrice}    <g:availability>${availability}</g:availability>
    <g:condition>${condition}</g:condition>
    <g:brand>${brand}</g:brand>
    <g:mpn>${sku}</g:mpn>
    <g:sku>${sku}</g:sku>
    <g:identifier_exists>no</g:identifier_exists>
    <g:google_product_category>${escapeXml(googleCategory)}</g:google_product_category>
    <g:product_type>${escapeXml(productType)}</g:product_type>
    <g:color>${colour}</g:color>
    <g:material>${material}</g:material>
    <g:item_group_id>${slug}</g:item_group_id>
    <g:shipping>
      <g:country>IN</g:country>
      <g:service>Standard</g:service>
      <g:price>49.00 INR</g:price>
    </g:shipping>
  </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
<channel>
  <title>PARADELLE — Kurtis</title>
  <link>${escapeXml(base)}</link>
  <description>PARADELLE curated Kurtis collection — Google Shopping feed</description>
${itemsXml}
</channel>
</rss>`;

  return new Response(xml, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=3600, s-maxage=3600',
    },
  });
}
