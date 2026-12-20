import { db } from '@/lib/server/base';
import { secret } from '@/lib/server/base';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get('token') || req.headers.get('authorization')?.replace('Bearer ', '');
  if (token !== secret('CRON_SECRET')) {
    return new Response('Unauthorized', { status: 401 });
  }
  try {
    // Apply full asset schema fix (matches 20261218000400_fix_asset_constraints.sql)
    await db().unsafe(`
      alter table shop.assets add column if not exists renditions jsonb not null default '{}';
      alter table shop.assets add column if not exists r2_etag text;
      alter table shop.assets add column if not exists migrated_at timestamptz;
      alter table shop.assets add column if not exists checksum text;
    `);
    await db().unsafe(`
      alter table shop.assets drop constraint if exists assets_bucket_check;
      alter table shop.assets add constraint assets_bucket_check check (
        bucket ~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$'
      );
      alter table shop.assets drop constraint if exists assets_purpose_check;
      alter table shop.assets add constraint assets_purpose_check check (purpose in ('product','logo','reference','generated'));
      alter table shop.assets drop constraint if exists assets_width_check;
      alter table shop.assets add constraint assets_width_check check (width > 0);
      alter table shop.assets drop constraint if exists assets_height_check;
      alter table shop.assets add constraint assets_height_check check (height > 0);
      create unique index if not exists assets_storage_path_unique on shop.assets(storage_path);
      create index if not exists assets_bucket_path on shop.assets(bucket, storage_path);
      create index if not exists assets_created_at on shop.assets(created_at desc);
      grant usage on schema shop to paradelle_runtime;
      grant select, insert, update, delete on shop.assets to paradelle_runtime;
      grant select, insert on shop.admin_activity_logs to paradelle_runtime;
    `);
    const [row] = await db().unsafe(`select conname from pg_constraint where conname='assets_bucket_check' limit 1`);
    return Response.json({ ok: true, constraint: (row as Record<string, unknown>)?.conname || 'created', bucketCheck: 'syntactic' });
  } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
    const code = (e as { code?: string })?.code;
    return Response.json({ ok: false, error: msg, code }, { status: 500 });
  }
}
