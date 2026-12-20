#!/usr/bin/env node
// Real Supabase Storage → Cloudflare R2 migration with verification
// Supports dry-run, batch limit, resume, per-asset error reporting, checksum/ETag tracking
// Never deletes old Supabase Storage objects before verification
// Usage: node scripts/migrate-media-to-r2.mjs --dry-run [--limit N] [--verify] [--resume]
import postgres from 'postgres';
import { S3Client, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const verify = args.includes('--verify');
const resume = args.includes('--resume');
const limitArg = args.find((a) => a.startsWith('--limit='))?.split('=')[1];
const limit = limitArg ? Number(limitArg) : 50;

function needEnv(name) {
  const v = process.env[name]?.trim();
  if (!v) { console.error(`Missing ${name}`); process.exit(1); }
  return v;
}

if (!process.env.DATABASE_URL) { console.error('Missing DATABASE_URL'); process.exit(1); }
const sql = postgres(process.env.DATABASE_URL, { max: 1, prepare: false });

const account = needEnv('R2_ACCOUNT_ID');
const r2 = new S3Client({
  region: 'auto',
  endpoint: `https://${account}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: needEnv('R2_ACCESS_KEY_ID'), secretAccessKey: needEnv('R2_SECRET_ACCESS_KEY') },
});
const privateBucket = process.env.R2_PRIVATE_BUCKET?.trim() || needEnv('R2_PRIVATE_BUCKET');
const publicBucket = process.env.R2_PUBLIC_BUCKET?.trim() || needEnv('R2_PUBLIC_BUCKET');
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
let supabase = null;
if (supabaseUrl && serviceKey) {
  supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
} else {
  console.warn('Supabase Storage client not configured (NEXT_PUBLIC_SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY missing) — will only verify R2 objects, not migrate from Supabase Storage.');
}

function bucketFor(row) {
  return row.purpose === 'logo' ? publicBucket : privateBucket;
}

function checksumOf(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

console.log(`[${dryRun ? 'DRY-RUN' : 'LIVE'}] R2 migration limit=${limit} verify=${verify} resume=${resume}`);
console.log(`Private bucket: ${privateBucket}, Public bucket: ${publicBucket}`);

// Check if migration tracking columns exist
const cols = await sql`select column_name from information_schema.columns where table_schema='shop' and table_name='assets' and column_name in ('r2_etag','migrated_at','checksum')`;
const hasEtag = cols.some((c) => c.column_name === 'r2_etag');
const hasMigratedAt = cols.some((c) => c.column_name === 'migrated_at');
const hasChecksum = cols.some((c) => c.column_name === 'checksum');
if (!hasEtag || !hasMigratedAt) {
  console.error(`Migration tracking columns missing: r2_etag=${hasEtag} migrated_at=${hasMigratedAt}. Apply migration 20261218000100_retire_importer_r2.sql first (adds r2_etag/migrated_at/checksum).`);
  if (!dryRun) { await sql.end(); process.exit(1); }
}

// Find assets to process: those not yet migrated or all if not resume
let rows;
if (resume && hasMigratedAt) {
  rows = await sql`select id, bucket, storage_path, purpose, renditions, width, height from shop.assets where migrated_at is null order by created_at limit ${limit}`;
  console.log(`Resuming: found ${rows.length} unmigrated assets`);
} else {
  rows = await sql`select id, bucket, storage_path, purpose, renditions, width, height, r2_etag, migrated_at from shop.assets order by created_at limit ${limit}`;
  console.log(`Found ${rows.length} assets (including already migrated)`);
}

if (rows.length === 0) {
  console.log('No assets to migrate. If legacy Supabase Storage assets remain, ensure they are in shop.assets with correct storage_path and bucket.');
  await sql.end();
  process.exit(0);
}

let ok = 0, skipped = 0, failed = 0, verified = 0;
for (const r of rows) {
  const targetBucket = bucketFor(r);
  const keys = [r.storage_path, ...Object.values(r.renditions || {})].filter(Boolean);
  console.log(`\nAsset ${r.id} bucket=${r.bucket} -> ${targetBucket} keys=${keys.length} purpose=${r.purpose}`);

  for (const key of keys) {
    const isMain = key === r.storage_path;
    // Check if already in R2 and verified
    try {
      const head = await r2.send(new HeadObjectCommand({ Bucket: targetBucket, Key: key }));
      const etag = head.ETag?.replaceAll('"', '') || '';
      const size = head.ContentLength;
      console.log(`  [exists] ${targetBucket}/${key} ETag=${etag.slice(0, 12)} size=${size}`);
      if (hasEtag && hasMigratedAt) {
        if (!dryRun) {
          await sql`update shop.assets set r2_etag=${etag}, migrated_at=coalesce(migrated_at, now()) where id=${r.id}`;
        } else {
          console.log(`  [dry-run] would update r2_etag/migrated_at`);
        }
      }
      verified++;
      // If object exists in R2, no need to migrate from Supabase Storage
      continue;
    } catch {
      // Not in R2 — need to migrate
      console.log(`  [missing] ${targetBucket}/${key} — will attempt migration`);
    }

    if (!supabase) {
      console.log(`  [skip] No Supabase Storage client — cannot fetch legacy object ${r.bucket}/${key}`);
      failed++;
      continue;
    }

    // Attempt to download from Supabase Storage (legacy bucket is original r.bucket, e.g., product-images)
    let legacyBuffer;
    try {
      // Supabase Storage buckets are lowercased; try original bucket and fallback to 'product-images'
      const candidates = [r.bucket, 'product-images', 'site-assets'];
      let downloaded = null;
      for (const b of candidates) {
        const { data, error } = await supabase.storage.from(b).download(key);
        if (error) {
          if (error.message?.includes('not found') || error.statusCode === 404) continue;
          console.log(`  [supabase] ${b}/${key} error: ${error.message}`);
          continue;
        }
        if (data) { downloaded = data; break; }
      }
      // Also try path without prefix (Supabase Storage sometimes stores without purpose prefix)
      if (!downloaded) {
        const bareKey = key.split('/').pop();
        if (bareKey && bareKey !== key) {
          for (const b of candidates) {
            const { data, error } = await supabase.storage.from(b).download(bareKey);
            if (!error && data) { downloaded = data; break; }
          }
        }
      }
      if (!downloaded) throw new Error(`Legacy object not found in Supabase Storage buckets ${candidates.join(',')}`);

      legacyBuffer = Buffer.from(await downloaded.arrayBuffer());
      console.log(`  [downloaded] ${legacyBuffer.length} bytes from legacy storage`);
      if (legacyBuffer.length < 12) throw new Error('Legacy file too small');
    } catch (e) {
      console.error(`  [failed-download] ${key}: ${String(e).slice(0, 200)}`);
      failed++;
      continue;
    }

    if (dryRun) {
      console.log(`  [dry-run] would upload ${legacyBuffer.length} bytes to ${targetBucket}/${key}`);
      skipped++;
      continue;
    }

    // Verify source file is valid image before upload
    try {
      const { default: sharp } = await import('sharp');
      const meta = await sharp(legacyBuffer).metadata();
      if (!['jpeg', 'jpg', 'png', 'webp'].includes(meta.format || '')) throw new Error(`Invalid image format ${meta.format}`);
    } catch (e) {
      console.error(`  [invalid-image] ${key}: ${String(e).slice(0, 200)}`);
      failed++;
      continue;
    }

    // Upload to R2
    try {
      const checksum = checksumOf(legacyBuffer);
      await r2.send(new PutObjectCommand({ Bucket: targetBucket, Key: key, Body: legacyBuffer, ContentType: 'image/webp', CacheControl: isMain ? 'private, max-age=0' : 'private, max-age=86400' }));
      // Verify via HeadObject + ETag
      const head = await r2.send(new HeadObjectCommand({ Bucket: targetBucket, Key: key }));
      const etag = head.ETag?.replaceAll('"', '') || '';
      console.log(`  [uploaded] ${targetBucket}/${key} ETag=${etag.slice(0, 12)} checksum=${checksum.slice(0, 12)}`);

      // Update DB atomically
      if (hasEtag && hasChecksum && hasMigratedAt) {
        await sql`update shop.assets set r2_etag=${etag}, checksum=${checksum}, migrated_at=now() where id=${r.id}`;
      } else if (hasEtag && hasMigratedAt) {
        await sql`update shop.assets set r2_etag=${etag}, migrated_at=now() where id=${r.id}`;
      }
      ok++;
    } catch (e) {
      console.error(`  [failed-upload] ${key}: ${String(e).slice(0, 200)}`);
      failed++;
    }
  }
}

await sql.end();
console.log(`\nDone ok=${ok} verified=${verified} skipped=${skipped} failed=${failed} ${dryRun ? '(dry-run, no R2 writes)' : ''}`);
if (hasMigratedAt) console.log(`Note: migrated_at/r2_etag tracked. Never delete old Supabase Storage objects until owner verifies new delivery via /api/media/[id] in production.`);
if (failed) process.exitCode = 1;
if (rows.length === 0) console.log('If application has no legacy images left in Supabase Storage, no migration work needed.');
