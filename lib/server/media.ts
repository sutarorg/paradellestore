import sharp from 'sharp';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { grants } from './auth';
import { need, tx, first, uid, audit, json, secret } from './base';
import type { Viewer } from '../admin/models';

function r2() {
  const account = secret('R2_ACCOUNT_ID');
  need(/^[0-9a-f]{32}$/.test(account), 503, 'Configuration required: R2_ACCOUNT_ID.');
  return new S3Client({
    region: 'auto',
    endpoint: `https://${account}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: secret('R2_ACCESS_KEY_ID'),
      secretAccessKey: secret('R2_SECRET_ACCESS_KEY'),
    },
  });
}

function bucketFor(purpose: string) {
  const cand = purpose === 'logo'
    ? (process.env.R2_PUBLIC_BUCKET?.trim() || process.env.R2_BUCKET?.trim() || 'paradelle-public')
    : (process.env.R2_PRIVATE_BUCKET?.trim() || process.env.R2_BUCKET?.trim() || 'paradelle-private');
  // Allow any bucket that looks like R2/paradelle, or explicitly allowed. User bucket "paradelle" must be allowed.
  const allowed = ['product-images', 'site-assets', 'paradelle', 'paradelle-private', 'paradelle-public'];
  if (allowed.includes(cand) || cand.startsWith('paradelle') || cand.includes('r2') || cand.includes('paradelle')) return cand;
  return purpose === 'logo' ? 'paradelle-public' : 'paradelle-private';
}

export const asPhoto = (a: Record<string, unknown>) => ({
  id: String(a.id),
  src: `/api/media/${a.id}`,
  alt: String(a.alt || ''),
  width: Number(a.width),
  height: Number(a.height),
});

export async function storeImage(
  bytes: Buffer,
  purpose: 'logo' | 'product',
  actor: Viewer,
  alt = '',
  square = false,
  mime?: string,
) {
  need(bytes.length <= 4 * 1024 * 1024, 413, 'Image too large.');
  const img = sharp(bytes, { limitInputPixels: 25000000, failOn: 'error' });
  const meta = await img.metadata();
  // tolerate mime aliases: image/jpeg vs jpeg/jpg, and allow missing mime from some clients
  const normMime = mime?.toLowerCase().replace('image/jpg','image/jpeg') || '';
  const fmt = meta.format ?? '';
  const mimeOk = !normMime || normMime === `image/${fmt}` || (normMime==='image/jpeg' && fmt==='jpeg') || (normMime==='image/png' && fmt==='png') || (normMime==='image/webp' && fmt==='webp');
  need(
    mimeOk &&
      ['jpeg', 'jpg', 'png', 'webp'].includes(fmt) &&
      (meta.pages ?? 1) === 1 &&
      (!square || meta.width === meta.height),
    422,
    'Unsupported image.',
  );
  const { data, info } = await img
    .rotate()
    .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  need(data.length <= 4194304, 413, 'Processed image too large.');
  const id = crypto.randomUUID(),
    bucket = bucketFor(purpose),
    path = `${purpose}/${id}.webp`;
  const client = r2();
  try {
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: path, Body: data, ContentType: 'image/webp', CacheControl: 'private, max-age=0' }));
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    need(false, 502, `Storage upload was not confirmed (${bucket}): ${msg.slice(0, 180)}`);
  }
  const paths = [path];
  const renditions: Record<string, string> = {};
  try {
    if (purpose === 'product')
      for (const width of [320, 640, 960]) {
        if (width >= info.width) continue;
        const resized = await sharp(data).resize({ width }).webp({ quality: 80 }).toBuffer();
        const name = path.replace('.webp', `.w${width}.webp`);
        try {
          await client.send(new PutObjectCommand({ Bucket: bucket, Key: name, Body: resized, ContentType: 'image/webp', CacheControl: 'private, max-age=86400' }));
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          need(false, 502, `Rendition upload not confirmed (${bucket}): ${msg.slice(0, 180)}`);
        }
        paths.push(name);
        renditions[width] = name;
      }
    return await tx(async (s) => {
      await grants(s, actor.id, [purpose === 'logo' ? 'settings' : 'catalogue']);
      // try with renditions column, fallback without if DB not migrated
      let a: Record<string, unknown>;
      try {
        a = first(
          await s`insert into assets(id,bucket,storage_path,purpose,width,height,alt,rights_confirmed,created_by,renditions) values(${id},${bucket},${path},${purpose},${info.width},${info.height},${alt},true,${actor.id},${json(renditions)}::text::jsonb) returning *` as unknown as Record<string, unknown>[],
        ) as unknown as Record<string, unknown>;
      } catch (e: unknown) {
        const code = String((e as { code?: string })?.code ?? '');
        if (code === '42703') {
          // column does not exist - insert without renditions (older schema)
          a = first(
            await s`insert into assets(id,bucket,storage_path,purpose,width,height,alt,rights_confirmed,created_by) values(${id},${bucket},${path},${purpose},${info.width},${info.height},${alt},true,${actor.id}) returning *` as unknown as Record<string, unknown>[],
          ) as unknown as Record<string, unknown>;
          // attach renditions in memory for response even if not persisted
          (a as Record<string, unknown> & { renditions?: unknown }).renditions = renditions;
        } else throw e;
      }
      await audit(s, actor.id, 'Image stored', 'asset', id, purpose);
      return asPhoto(a);
    });
  } catch (e) {
    try {
      await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: paths.map((Key) => ({ Key })) } }));
    } catch {}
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
  const client = r2();
  const key = (width && r.renditions?.[width]) || r.storage_path;
  const obj = await client.send(new GetObjectCommand({ Bucket: r.bucket, Key: key }));
  need(obj.Body, 502, 'Storage unavailable.');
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
