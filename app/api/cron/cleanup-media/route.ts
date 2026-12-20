import { tx } from '@/lib/server/base';
import { findOrphanAssets, purgeOrphanAssets } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = request.headers.get('authorization') || '';
  const cronSecret = process.env.CRON_SECRET || '';
  // Allow Vercel cron (Bearer CRON_SECRET) or manual with header
  if (cronSecret && auth !== `Bearer ${cronSecret}`) {
    // also check x-cron-secret for manual
    const alt = request.headers.get('x-cron-secret') || new URL(request.url).searchParams.get('secret');
    if (alt !== cronSecret) {
      return new Response('Unauthorized', { status: 401 });
    }
  }
  try {
    const deleted = await tx(async (s) => {
      const orphans = await findOrphanAssets(s);
      if (!orphans.length) return 0;
      return purgeOrphanAssets(s, orphans);
    });
    return Response.json({ ok: true, deleted });
  } catch (e) {
    console.error('cleanup-media failed', e);
    return Response.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
export async function POST(r: Request) {
  return GET(r);
}
