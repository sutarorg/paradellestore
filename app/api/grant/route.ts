import { db } from '@/lib/server/base';
export const runtime='nodejs';
export const dynamic='force-dynamic';
function authorized(req: Request){
  const auth = req.headers.get('authorization')||'';
  const cron = process.env.CRON_SECRET||'';
  if (cron && auth === `Bearer ${cron}`) return true;
  try {
    const u = new URL(req.url);
    if (cron && u.searchParams.get('cron')===cron) return true;
    if (cron && u.searchParams.get('token')===cron) return true;
  } catch {}
  return false;
}
export async function POST(req: Request){
  if (!authorized(req)) return new Response('Unauthorized', {status:401});
  try {
    const u = new URL(process.env.DATABASE_URL||'');
    const user = decodeURIComponent(u.username);
    await db().unsafe(`GRANT "paradelle_runtime" TO "${user.replaceAll('"','""')}"`);
    try {
      await db().unsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='paradelle_app') THEN CREATE ROLE paradelle_app NOLOGIN NOINHERIT; GRANT paradelle_runtime TO paradelle_app; END IF; END $$;`);
    } catch {}
    const m = await db().unsafe(`SELECT pg_has_role(current_user, 'paradelle_runtime', 'member') as member, current_user as cu`);
    return Response.json({ ok:true, user, member: (m as any)[0]?.member, cu:(m as any)[0]?.cu });
  } catch(e:any){
    return Response.json({ error: e.message, code:e.code }, {status:500});
  }
}
export async function GET(req: Request){ return POST(req); }
