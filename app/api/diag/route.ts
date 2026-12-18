import { configuredDB } from '@/lib/server/base';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(){
  const envCheck = (k:string)=> !!process.env[k]?.trim();
  const missing = [
    'DATABASE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'APP_HMAC_SECRET',
    'SITE_ORIGIN',
  ].filter(k=> !envCheck(k));
  // Check DATABASE_CA presence
  const hasCA = !!process.env.DATABASE_CA_PEM;
  // Try to report supabase URL and project ref without exposing keys
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  let supabaseHost = '';
  try{ supabaseHost = new URL(supabaseUrl).hostname; } catch {}
  const dbUrl = process.env.DATABASE_URL || '';
  let dbHost = '';
  let dbUser = '';
  try{
    const u = new URL(dbUrl);
    dbHost = u.hostname;
    dbUser = u.username;
  } catch {}
  // Try lightweight db connection test if not in build
  let dbTest = 'skipped';
  let dbError = '';
  if (envCheck('DATABASE_URL')){
    try{
      const { db } = await import('@/lib/server/base');
      // test simple query via db()
      const rows = await db()`select 1 as ok`;
      dbTest = rows?.[0]?.ok === 1 ? 'ok' : 'unexpected';
    } catch(e:any){
      dbTest='failed';
      dbError = (e?.message || String(e)).slice(0,300);
      const code = e?.code ? ` code=${e.code}` : '';
      dbError += code;
    }
  }
  let authTest = 'skipped';
  let authError = '';
  if (envCheck('NEXT_PUBLIC_SUPABASE_URL') && envCheck('NEXT_PUBLIC_SUPABASE_ANON_KEY')){
    try{
      const { supabase } = await import('@/lib/server/auth');
      const client = supabase();
      // Try a simple auth health check - get session not requiring login
      // Use signInWithPassword with dummy to see if service reachable, but avoid lockout
      // Instead fetch auth health via direct fetch
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL + '/auth/v1/health';
      const r = await fetch(url, { cache:'no-store', signal: AbortSignal.timeout(4000) } as any);
      authTest = r.ok ? 'ok' : `http_${r.status}`;
      if (!r.ok) authError = await r.text().then(t=> t.slice(0,200)).catch(()=> '');
    } catch(e:any){
      authTest='failed';
      authError = (e?.message || String(e)).slice(0,300);
      if (e?.code) authError+=` code=${e.code}`;
    }
  }
  return Response.json({
    ok: missing.length===0 && dbTest==='ok' && authTest==='ok',
    missing,
    hasCA,
    supabaseHost,
    dbHost,
    dbUser,
    dbTest,
    dbError,
    authTest,
    authError,
    siteOrigin: process.env.SITE_ORIGIN || '',
    vercelEnv: process.env.VERCEL_ENV || 'unknown',
    configured: missing.length===0,
  }, { headers: { 'cache-control':'no-store' }});
}
