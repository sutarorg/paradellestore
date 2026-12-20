// biome-ignore-all lint/suspicious/noAssignInExpressions lint/complexity/useLiteralKeys lint/suspicious/noExplicitAny lint/style/useTemplate lint/correctness/noUnusedVariables: meesho scraper - dynamic JSON, exec loops, template strings okay
import { meeshoUrl } from '../admin/rules';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36';

// Allowed Meesho image hosts — importer must not become SSRF mechanism
const ALLOWED_IMAGE_HOSTS = new Set([
  'images.meesho.com',
  'cdn.meesho.com',
  'supplier.meesho.com',
  'www.meesho.com',
  'meesho.com',
]);

export function isAllowedMeeshoImageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password || u.port) return false;
    // Reject private/loopback/link-local/internal
    const host = u.hostname.toLowerCase();
    if (['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(host)) return false;
    if (host.startsWith('10.') || host.startsWith('192.168.') || host.startsWith('172.')) {
      // 172.16.0.0 - 172.31.255.255 is private
      const parts = host.split('.').map(Number);
      if (parts[0] === 10) return false;
      if (parts[0] === 192 && parts[1] === 168) return false;
      if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return false;
    }
    if (host === '169.254.169.254' || host.endsWith('.internal')) return false; // link-local / cloud metadata
    // Must be Meesho domain or subdomain
    if (ALLOWED_IMAGE_HOSTS.has(host)) return true;
    if (host.endsWith('.meesho.com')) return true;
    return false;
  } catch {
    return false;
  }
}

function slugify(s: string) {
  return (
    s
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || `meesho-${crypto.randomUUID().slice(0, 8)}`
  );
}

function cleanText(s: string) {
  return s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function decodeHtml(s: string) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

export type MeeshoData = {
  url: string;
  title: string;
  description: string;
  shortDescription: string;
  pricePaise: number | null;
  compareAtPaise: number | null;
  images: string[];
  sizes: string[];
  highlights: string[];
  details: Record<string, string>;
  fabric: string;
  pattern: string;
  category: string;
  colour: string;
  rawHtml: string;
};

function extractJsonLd(html: string): unknown[] {
  const out: unknown[] = [];
  const re = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    try {
      const j = JSON.parse(m[1]);
      if (Array.isArray(j)) out.push(...j);
      else out.push(j);
    } catch {}
  }
  return out;
}

function extractNextData(html: string): unknown | null {
  const re1 = /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i;
  const m1 = html.match(re1);
  if (m1) {
    try {
      return JSON.parse(m1[1]);
    } catch {}
  }
  const re2 = /window\.__INITIAL_DATA__\s*=\s*({[\s\S]*?});/i;
  const m2 = html.match(re2);
  if (m2) {
    try {
      return JSON.parse(m2[1]);
    } catch {}
  }
  return null;
}

function findPrices(html: string): { price: number | null; mrp: number | null } {
  let price: number | null = null;
  let mrp: number | null = null;
  const jsonPriceRe = /"(?:price|selling_price|sellingPrice|actual_price|discounted_price)"\s*:\s*"?₹?\s*([\d,]+)"?/gi;
  let m: RegExpExecArray | null;
  while ((m = jsonPriceRe.exec(html))) {
    const v = parseInt(m[1].replace(/,/g, ''), 10);
    if (v > 10 && v < 100000) {
      if (price === null || v < price) price = v;
    }
  }
  const rupeeRe = /₹\s*([\d,]{2,6})/g;
  const candidates: number[] = [];
  while ((m = rupeeRe.exec(html))) {
    const v = parseInt(m[1].replace(/,/g, ''), 10);
    if (v > 10 && v < 100000) candidates.push(v);
  }
  if (candidates.length) {
    candidates.sort((a, b) => a - b);
    if (price === null) price = candidates[0];
    if (candidates.length > 1) mrp = candidates[candidates.length - 1];
    if (mrp === price) mrp = null;
    if (mrp !== null && price !== null && mrp <= price) mrp = null;
  }
  const mrpRe = /(?:MRP|Original Price|Compare at)[^₹\d]*₹\s*([\d,]+)/gi;
  while ((m = mrpRe.exec(html))) {
    const v = parseInt(m[1].replace(/,/g, ''), 10);
    if (v > 10 && v < 200000) mrp = v;
  }
  return { price, mrp };
}

function findSizes(html: string): string[] {
  const sizes: string[] = [];
  const jsonSizes = /"sizes?"\s*:\s*\[([^\]]+)\]/gi;
  let m: RegExpExecArray | null;
  while ((m = jsonSizes.exec(html))) {
    const inside = m[1];
    const tokens = inside.match(/"([A-Z0-9-]+)"/g);
    if (tokens) {
      for (const t of tokens) {
        const s = t.replace(/"/g, '').trim();
        if (/^(XXS|XS|S|M|L|XL|XXL|XXXL|2XL|3XL|4XL|Free Size|Onesize|\d{2,3})$/i.test(s)) sizes.push(s.toUpperCase());
      }
    }
  }
  const chipRe = />(XXS|XS|S|M|L|XL|XXL|XXXL|2XL|3XL|Free Size)<\/button/gi;
  while ((m = chipRe.exec(html))) {
    sizes.push(m[1].toUpperCase());
  }
  const uniq = [...new Set(sizes)];
  // No fabrication: if no sizes found, return empty — admin must enter manually
  return uniq.slice(0, 10);
}

function findImages(html: string): string[] {
  const imgs = new Set<string>();
  const re = /https:\/\/[^"' \n>]*meesho\.com\/images\/[^"' \n>]*\.(?:jpg|jpeg|png|webp)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    let url = m[0];
    url = url.replace(/\\u002F/g, '/').replace(/\\\//g, '/');
    // Validate host before adding
    if (isAllowedMeeshoImageUrl(url)) imgs.add(url);
  }
  const re2 = /https:\/\/[^"' \n]+(?:cdn|images)[^"' \n]*\.(?:jpg|jpeg|png|webp)/gi;
  while ((m = re2.exec(html))) {
    const u = m[0];
    if (u.includes('meesho') && isAllowedMeeshoImageUrl(u)) imgs.add(u);
  }
  // Also try og:image and jsonLd images
  const ogRe = /<meta[^>]*property="og:image"[^>]*content="([^"]+)"/gi;
  while ((m = ogRe.exec(html))) {
    const u = m[1].replace(/&amp;/g, '&');
    if (isAllowedMeeshoImageUrl(u)) imgs.add(u);
  }
  return [...imgs].slice(0, 10);
}

function findDetails(html: string): Record<string, string> {
  const details: Record<string, string> = {};
  const kvRe =
    /(?:Fabric|Pattern|Sleeve|Neck|Length|Occasion|Colour|Color|Care|Material|Work|Border|Dupatta|Kurta|Bottomwear|Net Quantity|Country of Origin)[^<]*<\/[^>]+>\s*[^<]*<(?:td|span|div|p)[^>]*>\s*([^<]{1,120})\s*</gi;
  let m: RegExpExecArray | null;
  while ((m = kvRe.exec(html))) {
    const keyMatch = html
      .slice(Math.max(0, m.index - 120), m.index)
      .match(/(Fabric|Pattern|Sleeve|Neck|Length|Occasion|Colour|Color|Care|Material|Work|Border|Net Quantity|Country)/i);
    if (keyMatch) {
      const key = keyMatch[1].toLowerCase();
      const val = cleanText(decodeHtml(m[1])).slice(0, 120);
      if (val && !details[key]) details[key] = val;
    }
  }
  const jsonlds = extractJsonLd(html);
  for (const j of jsonlds) {
    const r = j as Record<string, unknown>;
    if (Array.isArray(r.additionalProperty)) {
      for (const p of r.additionalProperty as Record<string, unknown>[]) {
        if (typeof p.name === 'string' && p.value) details[p.name.toLowerCase()] = String(p.value).slice(0, 120);
      }
    }
  }
  return details;
}

function findHighlights(html: string): string[] {
  const highlights: string[] = [];
  const sectionRe =
    /(?:Product Highlights|Highlights|Product Details|Additional Information|Specifications|Details)[\s\S]{0,800}?<(ul|ol)[^>]*>([\s\S]*?)<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = sectionRe.exec(html))) {
    const ul = m[2];
    const liRe = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    let li: RegExpExecArray | null;
    while ((li = liRe.exec(ul))) {
      const txt = cleanText(decodeHtml(li[1])).slice(0, 200);
      if (txt.length > 5) highlights.push(txt);
    }
  }
  if (!highlights.length) {
    const altRe = /(?:•|·|\*)\s*([^<\n]{10,120})/g;
    while ((m = altRe.exec(html))) {
      const t = cleanText(decodeHtml(m[1]));
      if (t.length > 10 && t.length < 120) highlights.push(t);
    }
  }
  return [...new Set(highlights)].slice(0, 20);
}

export async function scrapeMeesho(rawUrl: string): Promise<MeeshoData> {
  const url = meeshoUrl(rawUrl);
  if (!url) throw new Error('Use a valid Meesho product link like https://www.meesho.com/anarkali/p/614mbf');

  // Try with robust headers and one retry (Meesho WAF may block simple fetch)
  const headersSets: Record<string, string>[] = [
    {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-IN,en;q=0.9',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
      'Upgrade-Insecure-Requests': '1',
    },
    {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-IN,en;q=0.9',
      'Cache-Control': 'no-cache',
    },
  ];

  let res: Response | null = null;
  let lastErr: string = '';
  for (const h of headersSets) {
    try {
      const r = await fetch(url, {
        headers: h,
        redirect: 'follow',
        signal: AbortSignal.timeout(12000),
      });
      if (r.status === 404) throw new Error('Source product not found (404). Check the URL or enter product details manually.');
      if (r.status === 429) throw new Error('Source is rate limiting requests (429). Wait a minute and try again, or enter product details manually.');
      if (!r.ok) {
        lastErr = `HTTP ${r.status}`;
        continue; // try next headers set
      }
      res = r;
      break;
    } catch (e: any) {
      lastErr = e.message || String(e);
      if (lastErr.includes('404') || lastErr.includes('429')) throw e;
      // timeout or network — retry
      continue;
    }
  }
  if (!res) throw new Error(`Source product could not be accessed (${lastErr || 'network'}). Check the URL in your browser, or enter product details manually.`);
  const html = await res.text();
  if (html.length < 500) throw new Error('Source product page was empty or blocked. Enter product details manually.');
  // Detect bot/captcha/redirect — broader check
  if (/captcha|access denied|just a moment|checking your browser|cloudflare|unavailable|not found/i.test(html) && html.length < 8000) {
    // If page is Cloudflare challenge or bot block, don't leak internals
    // Check if we actually got JSON-LD or title despite block
    const hasJsonLd = /application\/ld\+json/.test(html);
    const hasTitle = /<title[^>]*>/.test(html);
    if (!hasJsonLd && !hasTitle) {
      throw new Error('Product information could not be extracted from this page (access blocked by Meesho). Please create the product manually in /admin/products/new using the Meesho price and images seen in your browser.');
    }
  }

  let title = '';
  const jsonlds = extractJsonLd(html);
  for (const j of jsonlds) {
    const r = j as Record<string, unknown>;
    if (typeof r.name === 'string' && r.name.length > 5) {
      title = cleanText(decodeHtml(r.name));
      break;
    }
  }
  if (!title) {
    const m =
      html.match(/<meta[^>]*property="og:title"[^>]*content="([^"]+)"/i) ||
      html.match(/<meta[^>]*name="title"[^>]*content="([^"]+)"/i);
    if (m) title = cleanText(decodeHtml(m[1]));
  }
  if (!title) {
    const m = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (m) title = cleanText(decodeHtml(m[1])).replace(/ \| Meesho.*$/i, '');
  }
  if (!title) title = `Meesho ${url.split('/p/')[1]}`;

  let description = '';
  for (const j of jsonlds) {
    const r = j as Record<string, unknown>;
    if (typeof r.description === 'string') {
      description = cleanText(decodeHtml(r.description));
      break;
    }
  }
  if (!description) {
    const m =
      html.match(/<meta[^>]*name="description"[^>]*content="([^"]+)"/i) ||
      html.match(/<meta[^>]*property="og:description"[^>]*content="([^"]+)"/i);
    if (m) description = cleanText(decodeHtml(m[1]));
  }

  const highlights = findHighlights(html);
  const details = findDetails(html);
  const { price, mrp } = findPrices(html);
  const images = findImages(html);
  const sizes = findSizes(html);

  let fullDesc = description;
  if (highlights.length) {
    fullDesc += (fullDesc ? '\n\n' : '') + 'Product Highlights:\n• ' + highlights.join('\n• ');
  }
  const detailLines = Object.entries(details).map(([k, v]) => `${k.charAt(0).toUpperCase() + k.slice(1)}: ${v}`);
  if (detailLines.length) {
    fullDesc += (fullDesc ? '\n\n' : '') + 'Additional Details:\n' + detailLines.join('\n');
  }
  const shortDescription = description ? description.slice(0, 200) : title.slice(0, 120);

  let category = '';
  const catMatch = url.match(/\/([a-z-]+)\/p\//i);
  if (catMatch) {
    const c = catMatch[1].toLowerCase();
    // Only use reliable categories, else leave empty for admin selection
    if (['anarkali', 'rayon', 'cotton', 'straight', 'long', 'other'].includes(c)) category = c;
    else category = ''; // require admin selection when uncertain
  }

  const fabric = details['fabric'] || details['material'] || '';
  const pattern = details['pattern'] || details['work'] || details['border'] || '';
  const colour = details['colour'] || details['color'] || '';

  return {
    url,
    title: title.slice(0, 240),
    description: fullDesc.slice(0, 12000) || title,
    shortDescription: shortDescription.slice(0, 200),
    pricePaise: price ? price * 100 : null,
    compareAtPaise: mrp ? mrp * 100 : null,
    images,
    sizes,
    highlights,
    details,
    fabric,
    pattern,
    category,
    colour,
    rawHtml: html.slice(0, 5000),
  };
}

export function draftFromMeesho(data: MeeshoData, slugHint?: string) {
  // Robust slug: url-safe, bounded, unique checked in http.ts via DB
  const baseSlug = slugify(slugHint || data.title);
  // Bounded product-specific suffix: first 4 chars of UUID (safe, not Date.now/Math.random alone)
  const suffix = crypto.randomUUID().slice(0, 4);
  const slug = `${baseSlug}-${suffix}`;

  // Bounded product-specific SKU base: 6 alnum chars + 4-char suffix (unique per product)
  const skuBase = data.title.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() || 'MSHO';
  const productSuffix = crypto.randomUUID().slice(0, 4).toUpperCase();
  const sku = `${skuBase}-${productSuffix}`;

  // Sizes: ONLY actually found — do NOT fabricate S,M,L,XL etc.
  const sizeList = data.sizes; // may be empty, admin must enter manually
  const shortDesc = data.shortDescription || data.title.slice(0, 120);
  let desc = data.description;
  if (!desc.includes('Highlights') && data.highlights.length) {
    desc += '\n\nImported highlights:\n• ' + data.highlights.join('\n• ');
  }

  // Category: use reliable extracted info or empty (admin selection required)
  const category = data.category || '';

  return {
    draft: {
      title: data.title,
      slug,
      sku,
      shortDescription: shortDesc,
      description: desc,
      category,
      tags: 'meesho-import',
      attrs: {
        fabric: (data.fabric || data.details['fabric'] || data.details['material'] || '').slice(0, 240),
        pattern: (data.pattern || data.details['pattern'] || '').slice(0, 240),
        sleeve: (data.details['sleeve'] || '').slice(0, 240),
        neckline: (data.details['neck'] || data.details['neckline'] || '').slice(0, 240),
        length: (data.details['length'] || '').slice(0, 240),
        occasion: (data.details['occasion'] || '').slice(0, 240),
        colour: (data.colour || data.details['colour'] || '').slice(0, 240),
        care: (data.details['care'] || '').slice(0, 12000),
        measurements: data.sizes.join(', ').slice(0, 200),
        // Do NOT invent garment properties — only what was actually extracted
        specifications: Object.entries(data.details)
          .map(([k, v]) => `${k}: ${v}`)
          .join('\n')
          .slice(0, 12000) + (data.highlights.length ? '\n\nHighlights:\n' + data.highlights.join('\n') : ''),
      },
      seoTitle: data.title.slice(0, 60),
      seoDescription: shortDesc.slice(0, 160),
      costs: {
        // Do NOT estimate purchase cost as 70% — leave unknown costs empty
        source: null,
        extras: null,
        packaging: null,
        shipping: null,
        feeFixed: null,
        reserve: null,
        feeRate: null,
        margin: null,
        discountAllowance: null,
        tax: 'unspecified' as const,
        gst: null,
        endings: false,
      },
      pricePaise: data.pricePaise,
      variants: sizeList.map((sz) => {
        // Variant SKU: product-specific suffix + size (avoid collisions across products)
        const vSuffix = crypto.randomUUID().slice(0, 4).toUpperCase();
        return {
          id: crypto.randomUUID(),
          size: sz,
          sku: `${skuBase}-${vSuffix}-${sz}`,
          stock: 0,
          enabled: true,
          colour: data.colour || undefined,
          priceOverride: null,
        };
      }),
      images: [] as never[],
      sourceUrl: data.url,
      sourcePrice: data.pricePaise,
      compareAt: data.compareAtPaise,
      // Never mark MRP as verified automatically
      mrpVerified: false,
      featured: false,
      bestseller: false,
      factsVerified: false,
      imageRights: false,
    },
    meta: {
      slug: baseSlug,
      images: data.images,
      sizes: data.sizes,
      highlights: data.highlights,
      details: data.details,
    },
  };
}
