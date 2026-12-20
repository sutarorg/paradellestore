// biome-ignore-all lint/suspicious/noAssignInExpressions lint/complexity/useLiteralKeys lint/suspicious/noExplicitAny lint/style/useTemplate lint/correctness/noUnusedVariables: meesho scraper - dynamic JSON, exec loops, template strings okay
import { meeshoUrl } from '../admin/rules';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36';

function slugify(s: string) {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || `meesho-${Date.now().toString(36)}`;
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
  // __NEXT_DATA__ or __INITIAL_DATA__ or hydration
  const re1 = /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i;
  const m1 = html.match(re1);
  if (m1) {
    try { return JSON.parse(m1[1]); } catch {}
  }
  const re2 = /window\.__INITIAL_DATA__\s*=\s*({[\s\S]*?});/i;
  const m2 = html.match(re2);
  if (m2) {
    try { return JSON.parse(m2[1]); } catch {}
  }
  return null;
}

function findPrices(html: string): { price: number | null, mrp: number | null } {
  // Look for patterns like ₹ 599, Rs. 799, "price":599, "selling_price":599
  let price: number | null = null;
  let mrp: number | null = null;
  // Try JSON price fields
  const jsonPriceRe = /"(?:price|selling_price|sellingPrice|actual_price|discounted_price)"\s*:\s*"?₹?\s*([\d,]+)"?/gi;
  let m: RegExpExecArray | null;
  while ((m = jsonPriceRe.exec(html))) {
    const v = parseInt(m[1].replace(/,/g, ''), 10);
    if (v > 10 && v < 100000) {
      if (price === null || v < price) price = v;
    }
  }
  // HTML ₹
  const rupeeRe = /₹\s*([\d,]{2,6})/g;
  const candidates: number[] = [];
  while ((m = rupeeRe.exec(html))) {
    const v = parseInt(m[1].replace(/,/g, ''), 10);
    if (v > 10 && v < 100000) candidates.push(v);
  }
  if (candidates.length) {
    candidates.sort((a,b)=>a-b);
    // smallest is likely selling price, largest is MRP
    if (price === null) price = candidates[0];
    if (candidates.length > 1) mrp = candidates[candidates.length-1];
    if (mrp === price) mrp = null;
    if (mrp !== null && price !== null && mrp <= price) mrp = null;
  }
  // Try to find MRP explicitly
  const mrpRe = /(?:MRP|Original Price|Compare at)[^₹\d]*₹\s*([\d,]+)/gi;
  while ((m = mrpRe.exec(html))) {
    const v = parseInt(m[1].replace(/,/g,''),10);
    if (v > 10 && v < 200000) mrp = v;
  }
  return { price, mrp };
}

function findSizes(html: string): string[] {
  const sizes: string[] = [];
  // Look for size options in JSON or buttons
  // Common pattern: "sizes":["S","M","L"] or size buttons
  const jsonSizes = /"sizes?"\s*:\s*\[([^\]]+)\]/gi;
  let m: RegExpExecArray | null;
  while ((m = jsonSizes.exec(html))) {
    const inside = m[1];
    const tokens = inside.match(/"([A-Z0-9-]+)"/g);
    if (tokens) {
      for (const t of tokens) {
        const s = t.replace(/"/g,'').trim();
        if (/^(XXS|XS|S|M|L|XL|XXL|XXXL|2XL|3XL|4XL|Free Size|Onesize|\d{2,3})$/i.test(s)) sizes.push(s.toUpperCase());
      }
    }
  }
  // Also look for size chips
  const chipRe = />(XXS|XS|S|M|L|XL|XXL|XXXL|2XL|3XL|Free Size)<\/button/gi;
  while ((m = chipRe.exec(html))) {
    sizes.push(m[1].toUpperCase());
  }
  // Dedupe, keep order
  const uniq = [...new Set(sizes)];
  // Fallback: if no sizes found but product is anarkali, offer common sizes
  if (!uniq.length) {
    // try to find size in text like "Sizes : M, L, XL"
    const txt = html.match(/Size[^<]{0,120}?(S|M|L|XL|XXL)/i);
    if (txt) {
      // give defaults
      return ['S','M','L','XL','XXL'];
    }
  }
  return uniq.slice(0, 10);
}

function findImages(html: string): string[] {
  const imgs = new Set<string>();
  // Meesho images are https://images.meesho.com/images/products/...
  const re = /https:\/\/[^"'\s>]*meesho\.com\/images\/[^"'\s>]*\.(?:jpg|jpeg|png|webp)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    let url = m[0];
    // Clean trailing punctuation, handle escaped
    url = url.replace(/\\u002F/g, '/').replace(/\\\//g, '/');
    // Upgrade to higher res if possible
    imgs.add(url);
  }
  // Also try generic cdn
  const re2 = /https:\/\/[^"'\s]+(?:cdn|images)[^"'\s]*\.(?:jpg|jpeg|png|webp)/gi;
  while ((m = re2.exec(html))) {
    const u = m[0];
    if (u.includes('meesho')) imgs.add(u);
  }
  return [...imgs].slice(0, 10);
}

function findDetails(html: string): Record<string,string> {
  const details: Record<string,string> = {};
  // Extract tables / key-value pairs that look like product details
  // e.g., <tr><td>Fabric</td><td>Cotton</td></tr> or <span>Fabric</span><span>Cotton</span>
  const kvRe = /(?:Fabric|Pattern|Sleeve|Neck|Length|Occasion|Colour|Color|Care|Material|Work|Border|Dupatta|Kurta|Bottomwear|Net Quantity|Country of Origin)[^<]*<\/[^>]+>\s*[^<]*<(?:td|span|div|p)[^>]*>\s*([^<]{1,120})\s*</gi;
  let m: RegExpExecArray | null;
  while ((m = kvRe.exec(html))) {
    const keyMatch = html.slice(Math.max(0, m.index - 120), m.index).match(/(Fabric|Pattern|Sleeve|Neck|Length|Occasion|Colour|Color|Care|Material|Work|Border|Net Quantity|Country)/i);
    if (keyMatch) {
      const key = keyMatch[1].toLowerCase();
      const val = cleanText(decodeHtml(m[1])).slice(0, 120);
      if (val && !details[key]) details[key] = val;
    }
  }
  // Try to parse JSON-LD additionalProperty
  const jsonlds = extractJsonLd(html);
  for (const j of jsonlds) {
    const r = j as Record<string, unknown>;
    if (Array.isArray(r.additionalProperty)) {
      for (const p of r.additionalProperty as Record<string, unknown>[]) {
        if (typeof p.name === 'string' && p.value) details[p.name.toLowerCase()] = String(p.value).slice(0,120);
      }
    }
    if (typeof r.description === 'string' && !details['description']) {
      // don't store, used elsewhere
    }
  }
  return details;
}

function findHighlights(html: string): string[] {
  const highlights: string[] = [];
  // Look for bullet lists near Product Details / Highlights
  const sectionRe = /(?:Product Highlights|Highlights|Product Details|Additional Information|Specifications|Details)[\s\S]{0,800}?<(ul|ol)[^>]*>([\s\S]*?)<\/\1>/gi;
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
  // Also try to find any bullet-like lines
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
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-IN,en;q=0.9',
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Meesho returned ${res.status}. Try again or check the link.`);
  const html = await res.text();
  if (html.length < 500) throw new Error('Meesho page was empty. Try again.');

  // Title
  let title = '';
  const jsonlds = extractJsonLd(html);
  for (const j of jsonlds) {
    const r = j as Record<string, unknown>;
    if (typeof r.name === 'string' && r.name.length > 5) { title = cleanText(decodeHtml(r.name)); break; }
  }
  if (!title) {
    const m = html.match(/<meta[^>]*property="og:title"[^>]*content="([^"]+)"/i) || html.match(/<meta[^>]*name="title"[^>]*content="([^"]+)"/i);
    if (m) title = cleanText(decodeHtml(m[1]));
  }
  if (!title) {
    const m = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (m) title = cleanText(decodeHtml(m[1])).replace(/ \| Meesho.*$/i, '');
  }
  if (!title) title = `Meesho ${url.split('/p/')[1]}`;

  // Description
  let description = '';
  for (const j of jsonlds) {
    const r = j as Record<string, unknown>;
    if (typeof r.description === 'string') { description = cleanText(decodeHtml(r.description)); break; }
  }
  if (!description) {
    const m = html.match(/<meta[^>]*name="description"[^>]*content="([^"]+)"/i) || html.match(/<meta[^>]*property="og:description"[^>]*content="([^"]+)"/i);
    if (m) description = cleanText(decodeHtml(m[1]));
  }

  // Extract all text blocks that look like description/highlights
  const highlights = findHighlights(html);
  const details = findDetails(html);
  const { price, mrp } = findPrices(html);
  const images = findImages(html);
  const sizes = findSizes(html);

  // Build full description from parts
  let fullDesc = description;
  if (highlights.length) {
    fullDesc += (fullDesc ? '\n\n' : '') + 'Product Highlights:\n• ' + highlights.join('\n• ');
  }
  const detailLines = Object.entries(details).map(([k,v]) => `${k.charAt(0).toUpperCase()+k.slice(1)}: ${v}`);
  if (detailLines.length) {
    fullDesc += (fullDesc ? '\n\n' : '') + 'Additional Details:\n' + detailLines.join('\n');
  }
  // Also add raw HTML snippets for admin to review
  const shortDescription = description ? description.slice(0, 200) : title.slice(0, 120);

  // Category inference from URL
  let category = '';
  const catMatch = url.match(/\/([a-z-]+)\/p\//i);
  if (catMatch) {
    const c = catMatch[1].toLowerCase();
    if (['anarkali','rayon','cotton','straight','long','other','kurti','kurtis','dress','saree','lehenga'].includes(c)) {
      if (['anarkali','rayon','cotton','straight','long','other'].includes(c)) category = c;
      else if (c.includes('anarkali')) category = 'anarkali';
      else if (c.includes('cotton')) category = 'cotton';
      else category = 'other';
    } else category = 'other';
  }

  // Fabric etc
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
  const slug = slugify(slugHint || data.title);
  const skuBase = data.title.replace(/[^A-Za-z0-9]/g,'').slice(0,6).toUpperCase() || 'MSHO';
  const sizeList = data.sizes.length ? data.sizes : ['S','M','L','XL','XXL'];
  const shortDesc = data.shortDescription || data.title.slice(0, 120);
  // Build description with all we found
  let desc = data.description;
  // Ensure we include everything
  if (!desc.includes('Highlights') && data.highlights.length) {
    desc += '\n\nImported highlights:\n• ' + data.highlights.join('\n• ');
  }

  return {
    draft: {
      title: data.title,
      slug: slug + '-' + Math.random().toString(36).slice(2,6),
      sku: skuBase + '-' + Date.now().toString().slice(-4),
      shortDescription: shortDesc,
      description: desc,
      category: data.category || 'other',
      tags: 'meesho-import',
      attrs: {
        fabric: (data.fabric || data.details['fabric'] || data.details['material'] || '').slice(0,240),
        pattern: (data.pattern || data.details['pattern'] || '').slice(0,240),
        sleeve: (data.details['sleeve'] || '').slice(0,240),
        neckline: (data.details['neck'] || data.details['neckline'] || '').slice(0,240),
        length: (data.details['length'] || '').slice(0,240),
        occasion: (data.details['occasion'] || '').slice(0,240),
        colour: (data.colour || data.details['colour'] || '').slice(0,240),
        care: (data.details['care'] || '').slice(0, 12000),
        measurements: data.sizes.join(', ').slice(0, 200),
        specifications: Object.entries(data.details).map(([k,v])=>`${k}: ${v}`).join('\n').slice(0, 12000) + (data.highlights.length ? '\n\nHighlights:\n' + data.highlights.join('\n') : ''),
      },
      seoTitle: data.title.slice(0, 60),
      seoDescription: shortDesc.slice(0, 160),
      costs: {
        source: data.pricePaise ? Math.round(data.pricePaise * 0.7) : null, // guess Cost, admin will correct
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
      variants: sizeList.map((sz, i) => ({
        id: crypto.randomUUID(),
        size: sz,
        sku: `${skuBase}-${sz}-${i}`,
        stock: 0,
        enabled: true,
        colour: data.colour || undefined,
        priceOverride: null,
      })),
      images: [], // will be filled after download
      sourceUrl: data.url,
      sourcePrice: data.pricePaise,
      compareAt: data.compareAtPaise,
      mrpVerified: !!data.compareAtPaise,
      featured: false,
      bestseller: false,
      factsVerified: false,
      imageRights: false,
    },
    meta: {
      slug,
      images: data.images,
      sizes: data.sizes,
      highlights: data.highlights,
      details: data.details,
    }
  };
}
