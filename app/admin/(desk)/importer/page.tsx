import { access } from '@/lib/admin/gateway';
import { Heading } from '@/components/admin/workbench';
import ImporterClient from '@/components/admin/importer-client';
import Link from 'next/link';

export const metadata = { title: 'Meesho importer' };

export default async function Page() {
  const a = await access();
  if (a.mode !== 'verified') {
    return (
      <>
        <Heading label="Catalogue" title="Importer unavailable" />
        <section className="ad-panel">
          <p>Sign in as catalogue admin to import.</p>
          <Link className="ad-textlink" href="/admin/login">Go to sign-in →</Link>
        </section>
      </>
    );
  }
  const allowed = a.user.permissions.includes('catalogue');
  if (!allowed) {
    return (
      <>
        <Heading label="Catalogue" title="Importer" />
        <section className="ad-panel"><p>This view requires catalogue permission.</p></section>
      </>
    );
  }
  return (
    <>
      <Heading
        label="Catalogue / Importer"
        title="Meesho importer"
        description="Paste a Meesho product link. Title, price, sizes, highlights and details are auto-filled as a draft."
      />
      <ImporterClient />
    </>
  );
}
