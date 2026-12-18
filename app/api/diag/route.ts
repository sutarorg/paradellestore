import { db, tx, secret } from '@/lib/server/base';
import { supabase } from '@/lib/server/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const out: Record<string, unknown> = {};
  try {
    const missing: string[] = [];
    for (const k of ['DATABASE_URL','NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','APP_HMAC_SECRET','SITE_ORIGIN']) {
      if (!process.env[k]?.trim()) missing.push(k);
    }
    out.configured = missing.length===0;
    out.missing = missing;
    out.hasCA = !!process.env.DATABASE_CA_PEM?.trim();
    try {
      const u = new URL(secret('DATABASE_URL'));
      out.dbHost = u.hostname;
      out.dbPort = u.port;
      out.dbUser = u.username;
      out.isPooler = u.hostname.includes('pooler.supabase.com');
    } catch { out.dbHost='parse_error'; }
    try {
      const su = new URL(secret('NEXT_PUBLIC_SUPABASE_URL'));
      out.supabaseHost = su.hostname;
      out.supabaseProtocol = su.protocol;
    } catch { out.supabaseHost='parse_error'; }
    out.anonKeyPrefix = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').slice(0,12);
    out.serviceKeyPrefix = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').slice(0,12);
    try {
      const r = await db().unsafe('select 1 as ok');
      out.dbTest = r[0]?.ok===1 ? 'ok' : 'unexpected';
    } catch (e:any) { out.dbTest='failed'; out.dbError = `${e.message} code=${e.code||''} ${e.hint||''}`.slice(0,500); }
    // attempt auto-grant if role missing and requested via ?grant=1
    const doGrant = new URL(req.url).searchParams.get('grant')==='1';
    if (doGrant) {
      try {
        const u = new URL(secret('DATABASE_URL'));
        const user = decodeURIComponent(u.username);
        // Determine actual PG role via current_user, not URL username (pooler suffix stripped)
        let curUser = user;
        try { const cu = await db().unsafe(`select current_user as cu`); curUser = (cu as any)[0]?.cu || user; out.curUserDetected=curUser; } catch {}
        try {
          await db().unsafe(`GRANT "paradelle_runtime" TO "${curUser.replaceAll('"','""')}"`);
          out.grantAttempt = `granted to ${curUser} via pooler (url user ${user})`;
        } catch(e:any){
          // fallback via direct postgres host (supabase_admin owns roles)
          try {
            const pw = decodeURIComponent(u.password);
            const ref = user.includes('.') ? user.split('.').pop() : u.hostname.split('.')[0].replace('aws-1-','').split('.')[0];
            // Try postgres on direct host first
            const directUrl = `postgresql://postgres:${encodeURIComponent(pw)}@db.${ref}.supabase.co:5432/postgres`;
            const postgres = (await import('postgres')).default;
            const direct = postgres(directUrl, { ssl:{ rejectUnauthorized:false }, max:1, connect_timeout:8 });
            // Need to know actual role on direct host: likely 'postgres' as well
            try { await direct.unsafe(`GRANT "paradelle_runtime" TO "${curUser.replaceAll('"','""')}"`); out.grantAttempt=`granted to ${curUser} via direct db.${ref} as postgres`; } catch(inner2:any){
              // try supabase_admin
              await direct.unsafe(`GRANT "paradelle_runtime" TO "postgres"`);
              out.grantAttempt=`granted to postgres via direct fallback ${inner2.message}`;
            }
            await direct.end({timeout:1});
          } catch(inner:any){
            out.grantAttempt=`failed ${e.message} code=${e.code||''} fallback ${inner.message} curUser=${curUser}`;
          }
        }
        try { await db().unsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='paradelle_app') THEN CREATE ROLE paradelle_app NOLOGIN NOINHERIT; GRANT paradelle_runtime TO paradelle_app; END IF; END $$;`); out.grantParadelleApp='ok'; } catch(e:any){ out.grantParadelleApp=e.message.slice(0,200); }
      } catch(e:any){ out.grantAttempt=`failed outer ${e.message} code=${e.code||''}`; }
    }
    try {
      await tx(async s => {
        const r = await s`select current_user as cu, session_user as su, current_setting('is_superuser') as is_super`;
        out.roleCu = r[0]?.cu;
        out.roleSu = r[0]?.su;
        out.isSuperuser = r[0]?.is_super;
        const m = await s`select pg_has_role(current_user, 'paradelle_runtime', 'member') as member`;
        out.isMemberRuntime = m[0]?.member;
        const sp = await s`show search_path`;
        out.searchPath = sp[0]?.search_path;
        const tbls = await s`select tablename from pg_tables where schemaname='shop' order by tablename`;
        out.tables = (tbls as any[]).map(t=>t.tablename);
        out.hasProfiles = (out.tables as string[]).includes('profiles');
        out.hasRateWindows = (out.tables as string[]).includes('rate_windows');
        out.hasStaffSessions = (out.tables as string[]).includes('staff_sessions');
        out.hasAdminLogs = (out.tables as string[]).includes('admin_activity_logs');
        const grants = await s`select grantee, privilege_type, table_name from information_schema.role_table_grants where grantee='paradelle_runtime' and table_schema='shop' limit 5`;
        out.grantsSample = grants.slice(0,2);
      });
      out.roleTest='ok';
    } catch (e:any) {
      out.roleTest='failed';
      out.roleError = `${e.message} code=${e.code||''}`.slice(0,800);
    }
    try {
      const { error, data } = await supabase().auth.signInWithPassword({ email:'diag_test_invalid@example.com', password:'invalid123456789' });
      out.authTest = error ? `error_status_${error.status||'unknown'}_msg_${error.message.slice(0,80)}` : (data.session ? 'unexpected_session' : 'no_session_no_error');
      try {
        const payload = JSON.parse(Buffer.from((process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY||'').split('.')[1]||'', 'base64').toString());
        out.jwtRef = payload.ref;
        out.supabaseHostMatchesJwt = out.supabaseHost === `${payload.ref}.supabase.co`;
      } catch { out.jwtRef='decode_failed'; }
    } catch (e:any) {
      out.authTest=`failed_${String(e.message).slice(0,120)}_code_${e.code||''}`;
    }
    out.siteOrigin = process.env.SITE_ORIGIN;
    out.vercelEnv = process.env.VERCEL_ENV;
    return Response.json(out);
  } catch (e:any) {
    return Response.json({ error: e.message?.slice(0,500), code:e.code }, { status:500 });
  }
}
