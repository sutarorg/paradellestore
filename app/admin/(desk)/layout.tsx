import { redirect } from 'next/navigation';
import { access } from '@/lib/admin/gateway';
import { Shell } from '@/components/admin/shell';
import { Heading, StateBox } from '@/components/admin/workbench';
import Link from 'next/link';

export default async function Desk({ children }: { children: React.ReactNode }) {
  const a = await access();
  if (a.mode === 'denied') redirect('/admin/login');
  if (a.mode === 'unavailable') {
    return (
      <Shell session={a}>
        <Heading label="Administration" title="Session unavailable" />
        <StateBox
          state={{
            state: 'error',
            message: 'The private service could not verify your session. This is a server configuration issue (database or auth), not your device. Please sign in again. If it persists, check Vercel env DATABASE_URL (must be transaction pooler 6543 with paradelle_app) and Supabase URL/keys match.',
          }}
        />
        <p className="ad-stack" style={{ marginTop: 16 }}>
          <Link className="ad-textlink" href="/admin/login">
            Go to sign-in →
          </Link>
        </p>
      </Shell>
    );
  }
  return <Shell session={a}>{children}</Shell>;
}
