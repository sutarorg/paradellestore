import { z } from 'zod';
import { authenticate, grants, login, logoutStaff, recoverStaff, supabase } from './auth';
import { execute, createLicensedReview } from './commands';
import { readStudio } from './studio';
import {
  receiptFor,
  reconcileOne,
  quote,
  paymentSession,
  verifyPayment,
  webhook,
  track,
  submitReview,
} from './checkout';
import { publicList, categories, publishedReviews } from './catalogue';
import { saveProduct } from './catalogue';
import { storeImage, deliverImage } from './media';
import { scrapeMeesho, draftFromMeesho } from './meesho';
import { maintain, runOne } from './worker';
import {
  secret,
  need,
  body,
  boundedBytes,
  clientIP,
  fresh,
  limit,
  equal,
  safeError,
  uid,
  tx,
  hash,
  first,
} from './base';
import type { Raw } from '../admin/rules';
export const guestCookie = 'paradelle_guest',
  staffCookie = 'paradelle_staff';
export const cookieAttrs = (days: number) =>
  `Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${days * 86400}`;
export const privateHeaders = {

  'cache-control': 'private, no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
};
export const respond = (data: unknown, status = 200, extra: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { ...privateHeaders, ...extra } });
const cookie = (r: Request, k: string) =>
  r.headers
    .get('cookie')
    ?.split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith(`${k}=`))
    ?.slice(k.length + 1) ?? '';
export function originCheck(r: Request) {
  const origin = r.headers.get('origin');
  const allowed = [
    process.env.SITE_ORIGIN || 'https://paradelle.store',
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
    process.env.E2B_SANDBOX_ID ? `https://3000-${process.env.E2B_SANDBOX_ID}.e2b.app` : '',
    ...(!process.env.VERCEL ? ['http://localhost:3000', 'http://127.0.0.1:3000'] : []),
  ];
  need(
    origin ? allowed.includes(origin) : !r.headers.get('cookie') || !!r.headers.get('authorization'),
    403,
    'Invalid request origin.',
  );
  need(r.headers.get('sec-fetch-site') !== 'cross-site', 403, 'Cross-site request rejected.');
}
function token(r: Request) {
  return r.headers.get('authorization')?.replace(/^Bearer /, '') || cookie(r, staffCookie);
}
function rawQuery(r: Request): Raw {
  return Object.fromEntries(new URL(r.url).searchParams);
}
export async function dispatchAdmin(r: Request, parts: string[], internal = false) {
  const [k, id, action] = parts;
  const verb = r.method;
  const ip = clientIP(r.headers);
  if (verb !== 'GET' && !internal) originCheck(r);
  if (k === 'auth') {
    if (id === 'login' && verb === 'POST') {
      const data = await login(await body(r, 4096), ip);
      return internal
        ? respond(data)
        : respond({ signedIn: true }, 200, {
            'set-cookie': `${staffCookie}=${data.token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${data.expiresIn}`,
          });
    }
    if (id === 'recover' && verb === 'POST') {
      await recoverStaff(await body(r, 2048), ip);
      return respond({ accepted: true }, 202);
    }
    if (id === 'reset' && verb === 'POST') {
      await limit('reset-ip', ip, 8, 3600);
      const b = z
        .object({
          tokenHash: z.string().regex(/^[A-Za-z0-9_-]{20,512}$/),
          password: z.string().min(12).max(256),
        })
        .strict()
        .parse(await body(r, 4096));
      const auth = supabase().auth;
      const { data, error } = await auth.verifyOtp({ token_hash: b.tokenHash, type: 'recovery' });
      need(!error && data.user, 401, 'Recovery link expired.');
      const recovered = data.user.id;
      await tx((s) => grants(s, recovered));
      const changed = await auth.updateUser({ password: b.password });
      need(!changed.error, 502, 'Password change not confirmed.');
      await tx((s) => s`delete from staff_sessions where admin_id=${recovered}`);
      await auth.signOut();
      return respond({ changed: true });
    }
    if (id === 'logout' && verb === 'POST') {
      await logoutStaff(token(r));
      return respond({ signedOut: true }, 200, {
        'set-cookie': `${staffCookie}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`,
      });
    }
    if (id === 'session' && verb === 'GET') return respond(await authenticate(token(r)));
    need(false, 404, 'Unknown operation.');
  }
  const v = await authenticate(token(r));
  if (verb === 'GET') {
    if (k === 'media' && id) return deliverImage(id, v);
    if (k === 'orders' && id && action === 'history' && parts.length === 3) {
      const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(10000)
        .parse(rawQuery(r).page ?? 1);
      return respond(
        await tx(async (s) => {
          await grants(s, v.id, ['orders', 'pii']);
          return s`select revision,manual,updated_by as actor,created_at at from fulfilment_revisions where order_id=${uid(id)} order by revision desc limit 20 offset ${(page - 1) * 20}`;
        }),
      );
    }
    need(
      [
        'dashboard',
        'analytics',
        'products',
        'orders',
        'customers',
        'inventory',
        'reviews',
        'pricing',
        'settings',
      ].includes(k) && parts.length <= 2,
      404,
      'Unknown resource.',
    );
    if ((k === 'orders' || k === 'customers') && new URL(r.url).searchParams.has('q'))
      need(false, 422, 'Use private POST search for customer fields.');
    return respond(await readStudio(v, parts, rawQuery(r)));
  }
  await limit('staff-write', v.id, 150, 60);
  if (k === 'importer' && verb === 'POST') {
    const cid = crypto.randomUUID();
    const previewOnly = new URL(r.url).searchParams.get('preview') === '1';
    const payload = await body(r, 16384);
    const rawUrl = typeof (payload as { url?: unknown })?.url === 'string' ? String((payload as { url?: string }).url).trim() : '';
    const { meeshoUrl } = await import('../admin/rules');
    need(meeshoUrl(rawUrl), 422, 'Use a valid Meesho link like https://www.meesho.com/anarkali/p/614mbf');
    await tx((s) => grants(s, v.id, ['catalogue']));

    // Stage: extraction — robust with fallback to minimal draft
    let data: Awaited<ReturnType<typeof scrapeMeesho>>;
    try {
      data = await scrapeMeesho(rawUrl);
      // Validate that we got meaningful data; if not, treat as blocked
      if (!data.title || data.title.startsWith('Meesho ') && !data.description && !data.images.length && !data.pricePaise) {
        console.error(JSON.stringify({ level: 'warn', correlationId: cid, operation: 'importer:scrape', stage: 'empty-data', url: rawUrl.slice(0,100) }));
        throw new Error('Product information could not be extracted from this page (empty). Enter product details manually.');
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(JSON.stringify({ level: 'error', correlationId: cid, operation: 'importer:scrape', stage: 'scrape-failed', message: msg.slice(0,300), url: rawUrl.slice(0,100) }));
      // Categorize known Meesho errors with actionable messages (never 503)
      if (msg.includes('404')) need(false, 404, 'Source product not found (404). The Meesho link may be expired or the product removed. Check the URL or create the product manually in /admin/products/new.');
      if (msg.includes('429')) need(false, 429, 'Source is rate limiting requests (429). Wait a minute and try again, or create the product manually.');
      if (msg.includes('blocked') || msg.includes('could not be extracted') || msg.includes('empty') || msg.includes('Access Denied') || msg.includes('captcha') || msg.includes('unavailable')) {
        need(false, 422, 'Product information could not be extracted from this page. Meesho may be blocking automated access or the product is unavailable. Please create the product manually in /admin/products/new and paste the Meesho price/images yourself.');
      }
      if (msg.includes('Meesho returned') || msg.includes('HTTP')) need(false, 502, `Source product could not be accessed: ${msg.slice(0,150)}. Verify the URL in your browser, or create the product manually. (${cid})`);
      // Fallback to minimal draft from URL path if scrape completely fails
      // This allows admin to still get a draft with sourceUrl prefilled
      try {
        const urlObj = new URL(rawUrl);
        const slugHint = urlObj.pathname.split('/').filter(Boolean)[0] || 'meesho-product';
        const titleHint = slugHint.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
        data = {
          url: rawUrl,
          title: titleHint.slice(0, 240) || 'Imported from Meesho',
          description: `Imported from ${rawUrl}\n\nPlease verify and complete all details: fabric, sizes, pricing, images.`,
          shortDescription: titleHint.slice(0, 120),
          pricePaise: null,
          compareAtPaise: null,
          images: [],
          sizes: [],
          highlights: [],
          details: {},
          fabric: '',
          pattern: '',
          category: '',
          colour: '',
          rawHtml: '',
        } as unknown as Awaited<ReturnType<typeof scrapeMeesho>>;
        console.error(JSON.stringify({ level: 'warn', correlationId: cid, operation: 'importer:scrape', stage: 'fallback-minimal-draft', titleHint }));
      } catch {
        need(false, 422, `Product import failed: ${msg.slice(0,150)}. Create the product manually in /admin/products/new. (${cid})`);
      }
    }

    if (previewOnly) {
      // Preview: show extracted data without creating draft, with eligibility
      const { isAllowedMeeshoImageUrl: checkHost } = await import('./meesho');
      const imageStatuses = data.images.slice(0, 5).map((u) => ({
        url: u,
        eligible: checkHost(u),
        status: checkHost(u) ? 'found' : 'rejected-invalid-host',
      }));
      return respond({ ...data, rawHtml: undefined, imageStatuses, correlationId: cid }, 200);
    }

    // Draft preparation: remove fabrications already handled in draftFromMeesho
    const { draft } = draftFromMeesho(data);

    // Ensure slug uniqueness: check DB, retry with suffix if conflict
    let finalSlug = draft.slug;
    for (let attempt = 0; attempt < 3; attempt++) {
      const exists = await tx(async (s) => s`select 1 from products where slug=${finalSlug} limit 1`);
      if (!exists.length) break;
      finalSlug = `${draft.slug.slice(0, 50)}-${crypto.randomUUID().slice(0, 4)}`;
    }
    draft.slug = finalSlug;

    // Ensure SKU uniqueness similarly (product SKU)
    if (draft.sku) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const exists = await tx(async (s) => s`select 1 from products where lower(sku)=lower(${draft.sku}) limit 1`);
        if (!exists.length) break;
        draft.sku = `${draft.sku.slice(0, 20)}-${crypto.randomUUID().slice(0, 3).toUpperCase()}`;
      }
    }

    // Image import pipeline: up to 5 permitted images, explicit statuses, SSRF-safe
    const { isAllowedMeeshoImageUrl } = await import('./meesho');
    const photos: { id: string; src: string; alt: string; width: number; height: number }[] = [];
    const imageResults: Array<{ url: string; status: string; assetId?: string; error?: string }> = [];

    for (const imgUrl of data.images.slice(0, 5)) {
      const entry: { url: string; status: string; assetId?: string; error?: string } = { url: imgUrl, status: 'found' };
      // 1. Validate source URL host
      if (!isAllowedMeeshoImageUrl(imgUrl)) {
        entry.status = 'failed';
        entry.error = 'Image host not allowed — only Meesho image domains are permitted.';
        imageResults.push(entry);
        continue;
      }
      entry.status = 'downloading';
      try {
        // 2-5. Fetch with timeout, validate redirects & response
        const ir = await fetch(imgUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
          signal: AbortSignal.timeout(8000),
          redirect: 'follow',
        });
        if (!ir.ok) {
          entry.status = 'failed';
          entry.error = `Image download failed: HTTP ${ir.status}. You can retry or upload another image.`;
          imageResults.push(entry);
          continue;
        }
        // Validate final URL after redirects is still allowed (SSRF prevention)
        const finalUrl = ir.url || imgUrl;
        if (!isAllowedMeeshoImageUrl(finalUrl)) {
          entry.status = 'failed';
          entry.error = 'Image redirect to disallowed host.';
          imageResults.push(entry);
          continue;
        }
        const clen = Number(ir.headers.get('content-length') || '0');
        if (clen > 4 * 1024 * 1024) {
          entry.status = 'failed';
          entry.error = 'Image too large (max 4 MB).';
          imageResults.push(entry);
          continue;
        }
        const ctype = ir.headers.get('content-type') || '';
        if (ctype && !['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].some((t) => ctype.includes(t))) {
          // Don't reject yet — verify via Sharp later, but warn
        }
        const buf = Buffer.from(await ir.arrayBuffer());
        if (buf.length < 12 || buf.length > 4 * 1024 * 1024) {
          entry.status = 'failed';
          entry.error = 'Image bytes invalid or too large.';
          imageResults.push(entry);
          continue;
        }
        entry.status = 'validating';
        // 8-9. Sharp validation happens inside storeImage
        entry.status = 'uploading';
        const ct = ir.headers.get('content-type') || undefined;
        const ph = await storeImage(buf, 'product', v, data.title.slice(0, 120), false, ct || undefined, { correlationId: cid, operation: 'importer:image' });
        entry.status = 'uploaded';
        entry.assetId = ph.id;
        photos.push(ph);
        imageResults.push(entry);
      } catch (e) {
        entry.status = 'failed';
        entry.error = e instanceof Error ? e.message.slice(0, 200) : 'Image could not be downloaded. You can retry or upload another image.';
        if (entry.error.includes('R2 upload failed')) entry.error = 'R2 upload failed: image could not be uploaded to Cloudflare. Check storage configuration and retry.';
        imageResults.push(entry);
        continue;
      }
    }

    draft.images = photos as never[];

    // Create draft — allow without images, but require at least title/category sanity
    // Note: saveProduct will enforce draftIssues(publish=false) which is lenient
    let created: Awaited<ReturnType<typeof saveProduct>>;
    try {
      created = await tx(async (s) => {
        await grants(s, v.id, ['catalogue']);
        return saveProduct(s, v, draft as never, null, 'draft');
      });
    } catch (e) {
      // Handle slug/sku duplicate with useful message
      const code = String((e as { code?: string })?.code ?? '');
      if (code === '23505') {
        need(false, 409, `Slug or SKU already exists. Retry import — a unique identifier will be generated. (${cid})`);
      }
      throw e;
    }

    return respond(
      {
        id: created.id,
        slug: draft.slug,
        title: draft.title,
        images: photos.length,
        imageResults,
        preview: { ...data, rawHtml: undefined },
        correlationId: cid,
        warnings: photos.length < data.images.length ? `${data.images.length - photos.length} image(s) failed — retry failed images or upload manually.` : undefined,
      },
      201,
    );
  }
  if (k === 'media' && verb === 'POST') {
    const cid = crypto.randomUUID();
    const buffer = await boundedBytes(r, 4400000);
    const form = await new Response(buffer, {
      headers: { 'content-type': r.headers.get('content-type') || '' },
    }).formData();
    const purpose = z.enum(['product', 'logo']).parse(form.get('purpose'));
    need(form.get('rights') === 'confirmed', 422, 'Image rights required.');
    await tx((s) =>
      grants(s, v.id, [purpose === 'logo' ? 'settings' : 'catalogue']),
    );
    const f = form.get('file');
    // Accept image/jpg alias as well
    const normalizedType = (f as File)?.type?.toLowerCase().replace('image/jpg', 'image/jpeg');
    need(
      f instanceof File && f.size <= 4194304 && ['image/jpeg', 'image/webp', 'image/png'].includes(normalizedType),
      422,
      'Expected a permitted image (JPEG, PNG or WebP, max 4 MB).',
    );
    try {
      const photo = await storeImage(Buffer.from(await f.arrayBuffer()), purpose, v, '', false, (f as File).type, {
        correlationId: cid,
        operation: `media:upload:${purpose}`,
      });
      return respond({ ...photo, correlationId: cid }, 201);
    } catch (e) {
      const code = String((e as { code?: string })?.code ?? '');
      if (['23514', '23502', '23503'].includes(code)) {
        // DB constraint failure after R2 upload — already cleaned up, show actionable
        need(false, 502, `Image reached storage but its media record could not be saved (DB constraint ${code}). The operation has been rolled back. Check product data and retry. (${cid})`);
      }
      throw e;
    }
  }
  const data = await body(r);
  if (id === 'search' && verb === 'POST' && (k === 'customers' || k === 'orders')) {
    const obj = z
      .object({
        q: z.string().max(150).optional(),
        status: z.string().max(64).optional(),
        sort: z.string().max(64).optional(),
        customerId: z.string().max(128).optional(),
        page: z.coerce.number().int().min(1).max(999999).optional(),
      })
      .parse(data);
    return respond(await readStudio(v, [k, 'search'], { ...obj, page: String(obj.page || 1) }));
  }
  if (k === 'reviews' && !id && verb === 'POST') return respond(await createLicensedReview(v, data), 201);
  const ref = id ? { id, revision: data.revision } : null;
  let cmd: unknown;
  if (k === 'commands' && verb === 'POST') cmd = data;
  else if (k === 'products') {
    if ((verb === 'POST' && !id) || (['PATCH', 'PUT'].includes(verb) && id && !action))
      cmd = { op: 'product.save', ref, draft: data.draft, intent: data.intent || 'draft' };
    else if (id && action === 'publish' && verb === 'POST')
      cmd = { op: 'product.transition', refs: [ref], to: 'published' };
    else if (id && verb === 'DELETE') cmd = { op: 'product.delete', ref };
  } else if (k === 'orders' && id && ['POST', 'PATCH', 'PUT'].includes(verb)) {
    if (action === 'refund')
      cmd = { op: 'order.refund', ref, amountPaise: data.amountPaise, reason: data.reason };
    else if (!action || action === 'fulfilment') cmd = { op: 'order.fulfil', ref, manual: data.manual };
  } else if (k === 'inventory' && verb === 'POST' && (action === 'adjust' || id === 'adjust'))
    cmd = { op: 'stock.adjust', ref: action ? ref : data.ref, delta: data.delta, reason: data.reason };
  else if (k === 'reviews' && action === 'moderate' && ['PATCH', 'POST'].includes(verb))
    cmd = { op: 'review.moderate', ref, to: data.to };
  else if (k === 'settings' && verb === 'PATCH') cmd = { ...data, op: 'settings.save' };
  need(cmd, 405, 'Operation not supported.');
  const result = await execute(v, cmd, r.headers.get('idempotency-key') ?? '');
  return respond(result, result.outcome === 'queued' ? 202 : 200);
}
export async function dispatch(r: Request, parts: string[]): Promise<Response> {
  const cid = crypto.randomUUID();
  try {
    const [k, id, sub] = parts;
    const path = parts.join('/'),
      ip = clientIP(r.headers),
      owner = cookie(r, guestCookie);
    if (k === 'admin') return await dispatchAdmin(r, parts.slice(1));
if (k === 'maintenance' && r.method === 'GET') {
      need(
        equal(r.headers.get('authorization') || '', `Bearer ${secret('CRON_SECRET')}`),
        401,
        'Unauthorised.',
      );
      await maintain();
      await reconcileOne();
      const t = Date.now();
      let count = 0;
      while (count < 6 && Date.now() - t < 25000 && (await runOne())) count++;
      return respond({ advanced: count });
    }
    if (path === 'payments/webhook' && r.method === 'POST')
      return respond(
        await webhook(
          await boundedBytes(r, 262144),
          r.headers.get('x-razorpay-signature') || '',
          r.headers.get('x-razorpay-event-id') || '',
        ),
      );
    if (r.method === 'GET') {
      const query = new URL(r.url).searchParams;
      const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(10000)
        .parse(query.get('page') || 1);
      if (k === 'media' && id && parts.length === 2) {
        const w = z
          .enum(['320', '640', '960', '1800'])
          .optional()
          .parse(query.get('w') ?? undefined);
        return await deliverImage(id, undefined, w);
      }
      if (k === 'products' || k === 'search') await limit('catalogue-read', ip, 180, 60);
      if (k === 'products' && id === 'categories') return respond({ categories: await categories() });
      if (k === 'products' && id && sub === 'reviews')
        return respond({ reviews: await publishedReviews(id, page), page, pageSize: 20 });
      if (k === 'products' && id) return respond(first((await publicList('', '', 1, 1, id)).products));
      if (k === 'search' || k === 'products')
        return respond(
          await publicList(
            z
              .string()
              .max(150)
              .parse(query.get('q') || ''),
            z
              .string()
              .max(80)
              .parse(query.get('category') || ''),
            page,
            z.coerce
              .number()
              .int()
              .min(1)
              .max(50)
              .parse(query.get('limit') || 24),
          ),
        );
    }
    need(r.method === 'POST', 405, 'Operation not supported.');
    originCheck(r);
    const b = await body(r, 32768);
    if (path === 'device/forget')
      return respond({ forgotten: true }, 200, { 'set-cookie': `${guestCookie}=; ${cookieAttrs(0)}` });
    if (path === 'orders/track') return respond(await track(b, ip));
    if (path === 'checkout/validate') {
      const who = /^[\w-]{43}$/.test(owner) ? owner : fresh();
      const q = await quote(b, who, r.headers.get('idempotency-key') || '', ip);
      return respond(q, 200, { 'set-cookie': `${guestCookie}=${who}; ${cookieAttrs(90)}` });
    }
    need(/^[\w-]{43}$/.test(owner), 403, 'Guest checkout session required.');
    if (['checkout/create-order', 'payments/create'].includes(path)) {
      await limit('payment-create', ip, 40, 600);
      return respond(await paymentSession(uid(b.quoteId), owner));
    }
    if (path === 'payments/verify') {
      await limit('payment-verify', ip, 60, 600);
      return respond(await verifyPayment(b, owner));
    }
    if (path === 'payments/receipt') return respond(await receiptFor(owner, b.quoteId));
    if (path === 'reviews' || (k === 'products' && sub === 'reviews'))
      return respond(await submitReview(k === 'products' ? { ...b, productId: id } : b, owner, ip), 201);
    if (path === 'analytics/purchase') {
      const data = z
        .object({ quoteId: z.uuid(), channel: z.enum(['ga', 'meta']) })
        .strict()
        .parse(b);
      const result = await tx(async (s) => {
        const o = first(
          await s`select o.id from orders o join checkout_intents i on i.id=o.intent_id join payments p on p.order_id=o.id where i.id=${data.quoteId} and i.owner_hash=${hash(owner)} and o.created_at>now()-interval '7 days'`,
        );
        const rows =
          await s`insert into analytics_claims(order_id,channel) values(${o.id},${data.channel}) on conflict do nothing returning order_id`;
        return rows.length > 0;
      });
      return respond({ send: result });
    }
    need(false, 404, 'Unknown endpoint.');
  } catch (e) {
    const f = safeError(e, { correlationId: cid, operation: parts.join('/'), stage: 'dispatch' });
    return respond(
      { error: { message: f.message, correlationId: cid } },
      f.status,
      f.status === 429 ? { 'retry-after': '900' } : {},
    );
  }
}
