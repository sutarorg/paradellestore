// biome-ignore-all lint/style/useTemplate lint/suspicious/noExplicitAny lint/performance/noImgElement lint/suspicious/noArrayIndexKey lint/suspicious/noAssignInExpressions lint/complexity/useLiteralKeys lint/complexity/useOptionalChain: importer preview UI - external images, dynamic data
'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { Button, InfoBox } from './workbench';

type Result = { ok: true; id: string; slug: string; title: string; images: number } | { ok: false; message: string };

export default function ImporterClient() {
  const [url, setUrl] = useState('');
  const [res, setRes] = useState<Result | null>(null);
  const [busy, start] = useTransition();
  const [preview, setPreview] = useState<any>(null);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setRes(null);
    setPreview(null);
    start(async () => {
      const fd = new FormData();
      fd.set('url', url.trim());
      // also support ?preview=1 to just fetch without creating
      const r = await fetch('/api/admin/importer', {
        method: 'POST',
        body: JSON.stringify({ url: url.trim() }),
        headers: { 'content-type': 'application/json' },
      });
      const j = await r.json().catch(() => null);
      if (r.ok && j?.id) {
        setRes({ ok: true, id: j.id, slug: j.slug, title: j.title, images: j.images ?? 0 });
        setPreview(j.preview ?? null);
      } else {
        setRes({ ok: false, message: j?.error?.message || j?.message || `Import failed (${r.status})` });
        if (j?.preview) setPreview(j.preview);
      }
    });
  }

  async function doPreview() {
    setRes(null);
    setPreview(null);
    start(async () => {
      const r = await fetch('/api/admin/importer?preview=1', {
        method: 'POST',
        body: JSON.stringify({ url: url.trim() }),
        headers: { 'content-type': 'application/json' },
      });
      const j = await r.json().catch(()=>null);
      if (r.ok) setPreview(j);
      else setRes({ ok:false, message: j?.error?.message || 'Preview failed' });
    });
  }

  return (
    <section className="ad-panel ad-stack">
      <form onSubmit={onSubmit} className="ad-stack">
        <label className="ad-field">
          <span>Meesho product URL</span>
          <input
            className="ad-input"
            placeholder="https://www.meesho.com/anarkali/p/614mbf"
            value={url}
            onChange={(e)=>setUrl(e.target.value)}
            required
            pattern="https://(www\.)?meesho\.com/.+/p/[A-Za-z0-9]+/?"
            title="https://www.meesho.com/.../p/..."
          />
          <small className="ad-muted">Example: https://www.meesho.com/anarkali/p/614mbf — any category, we parse title, price, sizes, highlights, details.</small>
        </label>
        <div style={{display:'flex', gap:8, flexWrap:'wrap'}}>
          <Button busy={busy} type="submit">Import as draft</Button>
          <Button secondary busy={busy} type="button" onClick={doPreview}>Preview only</Button>
          <Link className="ad-textlink" href="/admin/products" style={{alignSelf:'center', marginLeft:8}}>View products →</Link>
        </div>
      </form>

      {res && res.ok && (
        <InfoBox>
          <strong>Imported:</strong> {res.title}<br/>
          Draft created — <Link className="ad-textlink" href={`/admin/products/${res.id}/edit`}>Edit {res.slug}</Link> · {res.images} images {res.images? '' : '(add images manually)'}<br/>
          <Link className="ad-textlink" href="/admin/products">Go to Products (draft)</Link>
        </InfoBox>
      )}
      {res && !res.ok && (
        <InfoBox error>{res.message}</InfoBox>
      )}
      {preview && (
        <div className="ad-stack">
          <div className="ad-over">Preview · what we found</div>
          <div style={{display:'grid', gap:8}}>
            <div><strong>Title:</strong> {preview.title || '—'}</div>
            <div><strong>Price:</strong> {preview.pricePaise ? `₹${(preview.pricePaise/100).toFixed(0)}` : '—'} {preview.compareAtPaise ? `(MRP ₹${(preview.compareAtPaise/100).toFixed(0)})` : ''}</div>
            <div><strong>Sizes:</strong> {(preview.sizes||[]).join(', ') || '—'}</div>
            <div><strong>Highlights:</strong> {(preview.highlights||[]).slice(0,5).join(' • ') || '—'}</div>
            <div><strong>Fabric/Pattern:</strong> {preview.fabric || '—'} {preview.pattern ? `· ${preview.pattern}` : ''}</div>
            <div><strong>Images:</strong> {preview.images?.length || 0} found {preview.images?.length ? `(will try to import ${Math.min(5, preview.images.length)})` : ''}</div>
            {preview.images?.length ? <div style={{display:'flex', gap:6, flexWrap:'wrap'}}>{preview.images.slice(0,5).map((u:string,i:number)=><img key={i} src={u} alt="" style={{width:80, height:80, objectFit:'cover', borderRadius:6, border:'1px solid #ddd'}} />)}</div> : null}
            <div><strong>Details:</strong> <pre style={{whiteSpace:'pre-wrap', fontSize:12, background:'#f7f7f7', padding:8, borderRadius:6, maxHeight:200, overflow:'auto'}}>{JSON.stringify(preview.details||{}, null, 2)}</pre></div>
            <div className="ad-muted" style={{fontSize:12}}>Full description (draft will contain this):<br/><pre style={{whiteSpace:'pre-wrap', fontSize:12, background:'#f7f7f7', padding:8, borderRadius:6, maxHeight:260, overflow:'auto'}}>{preview.description||''}</pre></div>
          </div>
        </div>
      )}
      <p className="ad-muted" style={{fontSize:12}}>
        The importer creates a <strong>draft</strong> in <code>/admin/products</code>. Edit pricing, fix images (if any failed), verify garment facts, then publish. Nothing is published automatically.
      </p>
    </section>
  );
}
