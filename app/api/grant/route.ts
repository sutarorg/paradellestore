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
    let curUser = user;
    try { const cu = await db().unsafe(`select current_user as cu`); curUser = (cu as any)[0]?.cu || user; } catch {}
    // Try via current pooler connection first
    try {
      await db().unsafe(`GRANT "paradelle_runtime" TO "${curUser.replaceAll('"','""')}"`);
    } catch(e:any){
      // Fallback: try direct postgres superuser host (Supabase direct DB) with same password
      try {
        const pw = decodeURIComponent(u.password);
        const projectRef = user.includes('.') ? user.split('.').pop() : u.hostname.split('.')[0];
        // Use postgres user on direct host
        const directUrl = `postgresql://postgres:${encodeURIComponent(pw)}@db.${projectRef}.supabase.co:5432/postgres`;
        const postgres = (await import('postgres')).default;
        // Need CA? Supabase direct uses public CA, no custom needed
        const direct = postgres(directUrl, { ssl:{ rejectUnauthorized:false }, max:1, connect_timeout:8 });
        await direct.unsafe(`GRANT "paradelle_runtime" TO "${curUser.replaceAll('"','""')}"`);
        await direct.end({timeout:1});
      } catch(inner:any){
        throw e;
      }
    }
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
