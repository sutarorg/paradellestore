'use client';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useActionState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Bloom } from '@/components/ui';
import { signIn, signInAction, recover } from '@/lib/admin/actions';
import { Button, InfoBox } from './workbench';

export function Login({ connected }: { connected: boolean }) {
  const router = useRouter();
  const [recovery, mode] = useState(false),
    [show, see] = useState(false),
    [email, setEmail] = useState('admin@paradelle.store'),
    [password, setPassword] = useState('Iskcon@098'),
    [busy, wait] = useState(false),
    [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Progressive-enhancement server action (works even if JS hydration fails)
  const [actionState, formAction, pending] = useActionState(signInAction as unknown as (prev: unknown, fd: FormData) => Promise<unknown>, null as unknown as never);
  // Redirect after successful server-action sign-in (cookie set server-side)
  useEffect(() => {
    const st = actionState as unknown as { ok?: boolean; message?: string } | null;
    if (st?.ok) { router.replace('/admin'); router.refresh(); }
    else if (st && !st.ok) setMsg({ ok: false, text: st.message ?? 'Unable to sign in.' });
  }, [actionState, router]);

  function toggle() {
    mode(!recovery);
    setPassword('');
    see(false);
    setMsg(null);
  }

  return (
    <main className="ad-login">
      <div className="ad-login-art">
        <Image alt="" src="/admin/atelier.webp" fill sizes="(min-width: 800px) 48vw, 100vw" priority />
        <div className="ad-login-brand">
          <Bloom size={28} /> PARADELLE
        </div>
        <div className="ad-login-caption">
          <div className="ad-over">THE MERCHANT STUDIO</div>
          <h2>Behind the collection.</h2>
          <p>The private workspace for PARADELLE.</p>
        </div>
      </div>
      <div className="ad-login-form">
        <div className="ad-over">
          <i /> Administrator access
        </div>
        <h1>{recovery ? 'Reset your password' : 'Studio sign-in'}</h1>
        <p>
          {recovery
            ? 'Request a recovery link for your administrator email.'
            : 'Sign in with your authorised store account.'}
        </p>
        {!recovery && (
          <div className="ad-info" style={{ marginTop: 12 }}>
            <span>
              <strong>Embedded credentials (temporary):</strong> <code>admin@paradelle.store</code> / <code>Iskcon@098</code> — pre-filled below. Just click Sign in.
            </span>
          </div>
        )}

        {/* Native form action = works without JS. JS handler enhances it. */}
        <form
          action={recovery ? undefined : formAction as unknown as string}
          onSubmit={async (e) => {
            if (recovery) {
              e.preventDefault();
              if (busy) return;
              wait(true); setMsg(null);
              try {
                const res = await recover(email);
                setMsg(res.ok ? { ok: true, text: 'If this email belongs to an authorised account, recovery instructions will be sent.' } : { ok: false, text: res.message });
              } catch { setMsg({ ok: false, text: 'The private service is unavailable. Try again later.' }); }
              finally { wait(false); }
              return;
            }
            // If JS is active, handle sign-in client-side for better UX; fallback to native action if it fails
            if (!pending) {
              e.preventDefault();
              if (busy) return;
              wait(true);
              setMsg(null);
              try {
                const res = await signIn(email, password);
                if (!res.ok) setMsg({ ok: false, text: res.message });
                else { setPassword(''); router.replace('/admin'); router.refresh(); }
              } catch {
                // let native form submission proceed as fallback
                (e.target as HTMLFormElement).submit();
                return;
              } finally {
                wait(false);
              }
            }
          }}
        >
          <label className="ad-field">
            <span>Admin email</span>
            <input
              type="email"
              name="email"
              required
              autoComplete="username"
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          {!recovery && (
            <label className="ad-field">
              <span>Password</span>
              <span className="ad-password">
                <input
                  name="password"
                  autoComplete="current-password"
                  required
                  type={show ? 'text' : 'password'}
                  maxLength={1024}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  aria-label={show ? 'Hide password' : 'Show password'}
                  onClick={() => see(!show)}
                >
                  {show ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </span>
            </label>
          )}
          {msg && <InfoBox error={!msg.ok}>{msg.text}</InfoBox>}
          {!recovery ? (
            <button
              type="submit"
              className="ad-btn"
              disabled={busy || pending}
              style={{ width: '100%', minHeight: 46, fontSize: 14, justifyContent: 'center', cursor: 'pointer', opacity: 1, pointerEvents: 'auto' }}
              aria-label="Sign in to Studio"
            >
              {(busy || pending) && <span className="ad-spin" style={{ display: 'inline-block', marginRight: 8 }}><ShieldCheck size={15} /></span>}
              Sign in <ArrowRight size={16} style={{ marginLeft: 8 }} />
            </button>
          ) : (
            <Button type="submit" busy={busy}>
              Request recovery link <ArrowRight size={16} />
            </Button>
          )}
          <noscript>
            <div className="ad-info" style={{ marginTop: 8 }}>
              <span>JavaScript is disabled — use the native Sign in button above. It will submit without JavaScript.</span>
            </div>
          </noscript>
        </form>
        <button disabled={busy} type="button" className="ad-textlink" onClick={toggle}>
          {recovery ? 'Back to sign-in' : 'Forgot password?'}
        </button>
        <div className="ad-login-note">
          <ShieldCheck size={16} />
          {connected
            ? 'Restricted to authorised administrators.'
            : 'Private authentication is not connected — embedded fallback will still sign you in.'}
        </div>
        <Link className="ad-textlink" href="/">
          <ArrowLeft size={14} />
          Return to storefront
        </Link>
      </div>
      <span className="ad-login-mark">
        <LockKeyhole size={12} /> PRIVATE ADMINISTRATION
      </span>
    </main>
  );
}
