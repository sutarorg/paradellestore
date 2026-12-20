import sharp from 'sharp';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { grants } from './auth';
import { need, tx, first, uid, audit, json, secret, logDiagnostics, correlationId } from './base';
import type { Viewer } from '../admin/models';

// --- R2 configuration ---------------------------------------------------------

// Strict bucket name validation: S3 bucket rules (lowercase, 3-63, a-z0-9.-)
const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

function validateBucketName(bucket: string, purpose: string): void {
  need(bucket.length >= 3 && bucket.length <= 63, 503, `Configuration required: R2_${purpose.toUpperCase()}_BUCKET is missing or invalid.`);
  need(BUCKET_RE.test(bucket), 503, `Configuration required: R2_${purpose.toUpperCase()}_BUCKET has invalid syntax.`);
}

function r2() {
  const account = secret('R2_ACCOUNT_ID');
  need(/^[0-9a-f]{32}$/.test(account), 503, 'Configuration required: R2_ACCOUNT_ID is missing or invalid.');
  need(secret('R2_ACCESS_KEY_ID'), 503, 'Configuration required: R2_ACCESS_KEY_ID.');
  need(secret('R2_SECRET_ACCESS_KEY'), 503, 'Configuration required: R2_SECRET_ACCESS_KEY.');
  return new S3Client({
    region: 'auto',
    endpoint: `https://${account}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: secret('R2_ACCESS_KEY_ID'),
      secretAccessKey: secret('R2_SECRET_ACCESS_KEY'),
    },
  });
}

/**
 * Returns the configured bucket for the given purpose.
 * App code may use only configured private/public bucket names.
 * DB must accept those actual names (syntactically valid, non-empty).
 * Never accept bucket from browser.
 */
export function bucketFor(purpose: string): string {
  const isLogo = purpose === 'logo';
  const envKey = isLogo ? 'R2_PUBLIC_BUCKET' : 'R2_PRIVATE_BUCKET';
  const cand = (process.env[envKey]?.trim() || '').trim();
  if (!cand) {
    // No fallback to hardcoded bucket that may not exist — fail explicitly
    need(false, 503, `Configuration required: ${envKey} is not set. Set the actual Cloudflare R2 bucket name in Vercel Production env.`);
  }
  validateBucketName(cand, isLogo ? 'public' : 'private');
  // Additional safety: must be from allowed env, not arbitrary browser input
  // Purpose 'product' must use private bucket (unpublished drafts stay private)
  // 'logo' may use public bucket if intentionally published
  return cand;
}

// Exported for diagnostics / CORS documentation
export function r2ConfigSummary(): { privateBucket: string; publicBucket: string; accountId: string } {
  // Never expose secrets, only names
  return {
    privateBucket: process.env.R2_PRIVATE_BUCKET?.trim() || '(not set)',
    publicBucket: process.env.R2_PUBLIC_BUCKET?.trim() || '(not set)',
    accountId: process.env.R2_ACCOUNT_ID ? `${process.env.R2_ACCOUNT_ID.slice(0, 4)}…${process.env.R2_ACCOUNT_ID.slice(-4)}` : '(not set)',
  };
}

/** Admin/private photo — authenticated via /admin/media, works for drafts before publish */
export const asAdminPhoto = (a: Record<string, unknown>) => ({
  id: String(a.id),
  src: `/admin/media/${a.id}`,
  alt: String(a.alt || ''),
  width: Number(a.width),
  height: Number(a.height),
});
/** Public storefront photo — only for published products */
export const asPublicPhoto = (a: Record<string, unknown>) => ({
  id: String(a.id),
  src: `/api/media/${a.id}`,
  alt: String(a.alt || ''),
  width: Number(a.width),
  height: Number(a.height),
});
/** Legacy helper — now returns admin URL for draft-safe admin preview (review consumers before changing) */
export const asPhoto = asAdminPhoto;

type StoreImageOpts = {
  correlationId?: string;
  operation?: string;
};

/**
 * Secure server-to-R2 upload pipeline.
 * 1. Validates admin session & permission (caller already does grants, we re-check)
 * 2. Validates image type/size via Sharp (not just MIME)
 * 3. Generates unpredictable R2 key (server-only, no path traversal)
 * 4. Uploads original + renditions to configured private bucket (product) or public (logo)
 * 5. HeadObject verifies storage
 * 6. Inserts shop.assets record (DB + R2 consistency)
 * 7. On DB failure, deletes R2 objects (no orphans)
 */
export async function storeImage(
  bytes: Buffer,
  purpose: 'logo' | 'product',
  actor: Viewer,
  alt = '',
  square = false,
  mime?: string,
  opts: StoreImageOpts = {},
) {
  const cid = opts.correlationId || correlationId();
  const op = opts.operation || `storeImage:${purpose}`;

  need(bytes.length <= 4 * 1024 * 1024, 413, 'Image too large. Maximum 4 MB.');
  need(purpose === 'logo' || purpose === 'product', 422, 'Invalid image purpose.');

  // Sharp validation: actual binary format, not browser MIME
  const img = sharp(bytes, { limitInputPixels: 25_000_000, failOn: 'error' });
  let meta: import('sharp').Metadata;
  try {
    meta = await img.metadata();
  } catch (e) {
    logDiagnostics(e, { correlationId: cid, operation: op, stage: 'sharp-metadata' });
    need(false, 422, 'Unsupported image. Use JPEG, PNG or WebP.');
  }
  // Tolerate mime alias image/jpg -> image/jpeg
  const normMime = mime?.toLowerCase().replace('image/jpg', 'image/jpeg') || '';
  const fmt = meta.format ?? '';
  const mimeOk =
    !normMime ||
    normMime === `image/${fmt}` ||
    (normMime === 'image/jpeg' && fmt === 'jpeg') ||
    (normMime === 'image/png' && fmt === 'png') ||
    (normMime === 'image/webp' && fmt === 'webp');

  need(
    mimeOk &&
      ['jpeg', 'png', 'webp'].includes(fmt) &&
      (meta.pages ?? 1) === 1 &&
      (!square || meta.width === meta.height),
    422,
    'Unsupported image. Use JPEG, PNG or WebP, single frame, up to 25 MP.',
  );

  // Normalize: auto-rotate by EXIF, strip metadata, limit to 1800, webp optimize
  const { data, info } = await img
    .rotate()
    .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 85 })
    .toBuffer({ resolveWithObject: true });

  need(data.length <= 4 * 1024 * 1024, 413, 'Processed image too large. Maximum 4 MB.');
  need(info.width > 0 && info.height > 0, 422, 'Image dimensions must be positive.');

  const id = crypto.randomUUID();
  const bucket = bucketFor(purpose);
  // Unpredictable, server-generated key — no traversal, no client input
  const path = `${purpose}/${id}.webp`;
  const client = r2();

  // Upload original
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: path,
        Body: data,
        ContentType: 'image/webp',
        CacheControl: 'private, max-age=0',
      }),
    );
  } catch (e: unknown) {
    logDiagnostics(e, { correlationId: cid, operation: op, stage: 'r2-put-original' });
    need(false, 502, `R2 upload failed: image could not be uploaded to Cloudflare. Check storage configuration and retry. (${cid})`);
  }

  // Verify via HeadObject
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: path }));
  } catch (e) {
    logDiagnostics(e, { correlationId: cid, operation: op, stage: 'r2-head-verify-original' });
    try {
      await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: [{ Key: path }] } }));
    } catch {}
    need(false, 502, `R2 upload not verified: object missing after upload. (${cid})`);
  }

  const paths = [path];
  const renditions: Record<string, string> = {};

  try {
    if (purpose === 'product') {
      for (const width of [320, 640, 960]) {
        if (width >= info.width) continue;
        const resized = await sharp(data).resize({ width }).webp({ quality: 80 }).toBuffer();
        const name = path.replace('.webp', `.w${width}.webp`);
        try {
          await client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: name,
              Body: resized,
              ContentType: 'image/webp',
              CacheControl: 'private, max-age=86400',
            }),
          );
          // verify rendition
          await client.send(new HeadObjectCommand({ Bucket: bucket, Key: name }));
        } catch (e: unknown) {
          logDiagnostics(e, { correlationId: cid, operation: op, stage: `r2-put-rendition-${width}` });
          need(false, 502, `R2 upload failed: rendition ${width}px could not be stored. (${cid})`);
        }
        paths.push(name);
        renditions[String(width)] = name;
      }
    }

    // Single consistent schema: renditions column must exist.
    // Do not fallback with broken transaction — fail explicitly if missing.
    return await tx(async (s) => {
      await grants(s, actor.id, [purpose === 'logo' ? 'settings' : 'catalogue']);

      // Pre-check: ensure renditions column exists, else explicit schema error
      const colCheck = await s`select column_name from information_schema.columns where table_schema='shop' and table_name='assets' and column_name='renditions'`;
      need(colCheck.length > 0, 503, `Schema not configured: shop.assets.renditions column missing. Apply pending migrations. (${cid})`);

      let a: Record<string, unknown>;
      try {
        a = first(
          await s`insert into assets(id,bucket,storage_path,purpose,width,height,alt,rights_confirmed,created_by,renditions) values(${id},${bucket},${path},${purpose},${info.width},${info.height},${alt},true,${actor.id},${json(renditions)}::text::jsonb) returning *` as unknown as Record<string, unknown>[],
        ) as unknown as Record<string, unknown>;
      } catch (e) {
        logDiagnostics(e, { correlationId: cid, operation: op, stage: 'db-insert-assets' });
        // Re-throw for safeError to categorize (23514 bucket check, 23502 not null, etc.)
        throw e;
      }

      await audit(s, actor.id, 'Image stored', 'asset', id, `${purpose} ${bucket}/${path} cid=${cid}`);
      return asPhoto(a);
    });
  } catch (e) {
    // DB failed after R2 upload -> delete uploaded objects (no orphans)
    logDiagnostics(e, { correlationId: cid, operation: op, stage: 'db-rollback-cleanup-r2' });
    try {
      await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: paths.map((Key) => ({ Key })) } }));
    } catch (cleanupErr) {
      logDiagnostics(cleanupErr, { correlationId: cid, operation: op, stage: 'r2-cleanup-failed' });
    }
    throw e;
  }
}

export async function deliverImage(id: string, v?: Viewer, width?: string) {
  const r = await tx(async (s) => {
    const a = first(await s`select * from assets where id=${uid(id)}`);
    if (v) {
      if (a.purpose === 'logo') await grants(s, v.id, ['settings']);
      else
        need(
          v.permissions.includes('catalogue') ||
            (v.permissions.includes('orders') && v.permissions.includes('pii')),
          403,
          'Image access denied.',
        );
    } else {
      const approved =
        await s`select 1 from product_images i join products p on p.id=i.product_id where i.asset_id=${id} and p.status='published' union all select 1 from store_settings where sections#>>'{identity,logo,id}'=${id} limit 1`;
      need(approved.length, 404, 'Image not found.');
    }
    return a;
  });

  // Security: ensure bucket from DB is one we expect (not arbitrary from tampered row)
  // For published images, bucket should be private bucket (product drafts remain private)
  // Public bucket only for logo
  if (r.purpose === 'product') {
    const expected = process.env.R2_PRIVATE_BUCKET?.trim();
    if (expected && r.bucket !== expected) {
      // Legacy assets may have old bucket names (product-images) — allow read for migration
      const legacy = ['product-images', 'site-assets', 'paradelle', 'paradelle-private', 'paradelle-public'];
      need(legacy.includes(r.bucket) || r.bucket === expected || r.bucket.includes('paradelle') || r.bucket.includes('r2'), 404, 'Image not found.');
    }
  }

  const client = r2();
  const key = (width && (r.renditions as Record<string, string>)?.[width]) || (r.storage_path as string);
  const obj = await client.send(new GetObjectCommand({ Bucket: r.bucket as string, Key: key }));
  need(obj.Body, 502, 'Storage unavailable. Try again.');
  const body = obj.Body as unknown as { transformToByteArray?: () => Promise<Uint8Array>; transformToWebStream?: () => ReadableStream };
  let bytes: Uint8Array;
  const maybe = body as { transformToByteArray?: unknown };
  if (typeof maybe.transformToByteArray === 'function') bytes = await (maybe.transformToByteArray as () => Promise<Uint8Array>)();
  else bytes = new Uint8Array(await new Response(body as unknown as ReadableStream).arrayBuffer());

  return new Response(bytes as unknown as BodyInit, {
    headers: {
      'content-type': 'image/webp',
      'cache-control': v ? 'private, no-store' : 'public, max-age=86400, immutable',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  });
}

/** Delete a batch of assets from R2 (all renditions + original) and DB. Used for product delete & leaked image cleanup. */
export async function deleteR2Objects(assets: { bucket: string; storage_path: string; renditions?: Record<string, string> | null }[]) {
  if (!assets.length) return;
  const byBucket = new Map<string, string[]>();
  for (const a of assets) {
    const bucket = (a.bucket || '').trim();
    if (!bucket) continue;
    const keys = [a.storage_path, ...Object.values(a.renditions || {})].filter(Boolean) as string[];
    if (!keys.length) continue;
    const list = byBucket.get(bucket) || [];
    list.push(...keys);
    byBucket.set(bucket, list);
  }
  const client = r2();
  for (const [Bucket, Keys] of byBucket) {
    // R2 DeleteObjects supports up to 1000 keys per request
    for (let i = 0; i < Keys.length; i += 1000) {
      const chunk = Keys.slice(i, i + 1000).map((Key) => ({ Key }));
      try {
        await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: chunk } }));
      } catch (e) {
        logDiagnostics(e, { operation: `deleteR2Objects:${Bucket}`, stage: `count:${chunk.length}` });
        // Continue — DB cleanup still attempted; R2 orphan will be retried by cron
      }
    }
  }
}

/** Find orphan assets (uploaded but not referenced in product_images or store logo). */
export async function findOrphanAssets(
  s: import('./base').Tx,
  candidateIds?: string[],
): Promise<{ id: string; bucket: string; storage_path: string; renditions: Record<string, string> | null }[]> {
  if (candidateIds?.length) {
    // Only those candidates that are truly orphan (not used elsewhere)
    return (await s`
      select a.id, a.bucket, a.storage_path, a.renditions
      from shop.assets a
      where a.id = any(${s.array(candidateIds)}::uuid[])
        and a.id not in (select asset_id from shop.product_images)
        and a.id not in (
          select nullif(sections#>>'{identity,logo,id}','')::uuid
          from shop.store_settings
          where nullif(sections#>>'{identity,logo,id}','') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        )
    `) as unknown as { id: string; bucket: string; storage_path: string; renditions: Record<string, string> | null }[];
  }
  // Leaked uploads older than 1h that were never attached
  return (await s`
    select a.id, a.bucket, a.storage_path, a.renditions
    from shop.assets a
    where a.purpose = 'product'
      and a.created_at < now() - interval '1 hour'
      and a.id not in (select asset_id from shop.product_images)
  `) as unknown as { id: string; bucket: string; storage_path: string; renditions: Record<string, string> | null }[];
}

/** Delete orphan assets from R2 and DB. Returns deleted count. */
export async function purgeOrphanAssets(
  s: import('./base').Tx,
  assets: { id: string; bucket: string; storage_path: string; renditions: Record<string, string> | null }[],
) {
  if (!assets.length) return 0;
  await deleteR2Objects(assets);
  await s`delete from shop.assets where id = any(${s.array(assets.map((a) => a.id))}::uuid[])`;
  return assets.length;
}

/**
 * Required Cloudflare R2 CORS configuration (apply in Cloudflare dashboard):
 *
 * Private bucket (product drafts): NOT public. No public access, only presigned or authenticated via /api/media/[id].
 * Public bucket (logo, if used): Allow GET from https://paradelle.store
 *
 * For direct browser-to-R2 presigned uploads (if enabled in future):
 * CORS Rule:
 *   AllowedOrigins: ["https://paradelle.store"]
 *   AllowedMethods: ["PUT"]
 *   AllowedHeaders: ["content-type"]
 *   ExposeHeaders: ["ETag"]
 *   MaxAgeSeconds: 3600
 *
 * Do NOT use wildcard origins for production upload flow.
 * Vercel Preview origins (https://*.vercel.app) only for preview env.
 */
