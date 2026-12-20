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
    // Apply bucket constraint fix
    await db().unsafe(`
      alter table shop.assets drop constraint if exists assets_bucket_check;
      alter table shop.assets add constraint assets_bucket_check check (
        bucket in ('product-images','site-assets','paradelle','paradelle-private','paradelle-public')
        or bucket like 'paradelle-%'
        or bucket like '%paradelle%'
        or bucket like '%r2%'
      );
    `);
    // Ensure renditions column exists
    await db().unsafe(`
      alter table shop.assets add column if not exists renditions jsonb not null default '{}';
    `);
    const [row] = await db().unsafe(`select conname from pg_constraint where conname='assets_bucket_check' limit 1`);
    return Response.json({ ok: true, constraint: (row as any)?.conname || 'created' });
  } catch (e: any) {
    return Response.json({ ok: false, error: e.message, code: e.code }, { status: 500 });
  }
}
