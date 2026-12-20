// biome-ignore-all lint/style/useTemplate lint/suspicious/noExplicitAny lint/performance/noImgElement lint/suspicious/noArrayIndexKey lint/suspicious/noAssignInExpressions lint/complexity/useLiteralKeys lint/complexity/useOptionalChain: importer preview UI - external images, dynamic data
'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { Button, InfoBox } from './workbench';

type ImageResult = { url: string; status: string; assetId?: string; error?: string };
type Result =
  | { ok: true; id: string; slug: string; title: string; images: number; imageResults?: ImageResult[]; warnings?: string }
  | { ok: false; message: string; correlationId?: string };

export default function ImporterClient() {
  const [url, setUrl] = useState('');
  const [res, setRes] = useState<Result | null>(null);
  const [busy, start] = useTransition();
  const [preview, setPreview] = useState<any>(null);
  const [imageStatuses, setImageStatuses] = useState<ImageResult[] | null>(null);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setRes(null);
    setPreview(null);
    setImageStatuses(null);
    start(async () => {
      const r = await fetch('/api/admin/importer', {
        method: 'POST',
        body: JSON.stringify({ url: url.trim() }),
        headers: { 'content-type': 'application/json' },
      });
      const j = await r.json().catch(() => null);
      if (r.ok && j?.id) {
        setRes({ ok: true, id: j.id, slug: j.slug, title: j.title, images: j.images ?? 0, imageResults: j.imageResults, warnings: j.warnings });
        setPreview(j.preview ?? null);
        setImageStatuses(j.imageResults ?? null);
      } else {
        const msg = j?.error?.message || j?.message || `Import failed (${r.status})`;
        const cid = j?.error?.correlationId || j?.correlationId;
        setRes({ ok: false, message: cid ? `${msg} [${cid}]` : msg, correlationId: cid });
        if (j?.preview) setPreview(j.preview);
        if (j?.imageResults) setImageStatuses(j.imageResults);
      }
    });
  }

  async function doPreview() {
    setRes(null);
    setPreview(null);
    setImageStatuses(null);
    start(async () => {
      const r = await fetch('/api/admin/importer?preview=1', {
        method: 'POST',
        body: JSON.stringify({ url: url.trim() }),
        headers: { 'content-type': 'application/json' },
      });
      const j = await r.json().catch(() => null);
      if (r.ok) {
        setPreview(j);
        setImageStatuses(j.imageStatuses ?? null);
      } else setRes({ ok: false, message: j?.error?.message || 'Preview failed' });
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
            onChange={(e) => setUrl(e.target.value)}
            required
            pattern="https://(www\.)?meesho\.com/.+/p/[A-Za-z0-9]+/?"
            title="https://www.meesho.com/.../p/..."
          />
          <small className="ad-muted">
            Example: https://www.meesho.com/anarkali/p/614mbf — we extract title, price, sizes (if present), highlights, details, images. Nothing is published automatically.
            <br />
            <em>Manual review required:</em> sourcing cost, MRP verification, sizes if missing, fabric/colour, stock, image rights.
          </small>
        </label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button busy={busy} type="submit">Import as draft</Button>
          <Button secondary busy={busy} type="button" onClick={doPreview}>
            Preview only
          </Button>
          <Link className="ad-textlink" href="/admin/products" style={{ alignSelf: 'center', marginLeft: 8 }}>
            View products →
          </Link>
        </div>
      </form>

      {res && res.ok && (
        <InfoBox>
          <strong>Imported:</strong> {res.title}
          <br />
          Draft created — <Link className="ad-textlink" href={`/admin/products/${res.id}/edit`}>Edit {res.slug}</Link> · {res.images} images{' '}
          {res.images ? '' : '(add images manually — no sizes were fabricated)'}
          <br />
          {res.warnings && <span style={{ color: '#92400e' }}>{res.warnings}</span>}
          <br />
          <Link className="ad-textlink" href="/admin/products">
            Go to Products (draft)
          </Link>
        </InfoBox>
      )}
      {res && !res.ok && <InfoBox error>{res.message}</InfoBox>}

      {imageStatuses && (
        <div className="ad-stack">
          <div className="ad-over">Image import status</div>
          <ul style={{ display: 'grid', gap: 6, margin: 0, padding: 0, listStyle: 'none' }}>
            {imageStatuses.map((ir, i) => (
              <li
                key={i}
                style={{
                  display: 'flex',
                  gap: 8,
                  alignItems: 'center',
                  padding: '6px 8px',
                  borderRadius: 6,
                  background: ir.status === 'uploaded' ? '#ecfdf5' : ir.status === 'failed' ? '#fef2f2' : '#f3f4f6',
                  border: `1px solid ${ir.status === 'uploaded' ? '#a7f3d0' : ir.status === 'failed' ? '#fecaca' : '#e5e7eb'}`,
                }}
              >
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '2px 6px',
                    borderRadius: 4,
                    background: ir.status === 'uploaded' ? '#10b981' : ir.status === 'failed' ? '#ef4444' : '#6b7280',
                    color: 'white',
                    textTransform: 'uppercase',
                  }}
                >
                  {ir.status}
                </span>
                <span style={{ fontSize: 12, wordBreak: 'break-all', flex: 1 }}>{ir.url.slice(0, 80)}…</span>
                {ir.error && <span style={{ fontSize: 11, color: '#991b1b' }}>{ir.error}</span>}
              </li>
            ))}
          </ul>
          <small className="ad-muted">Up to 5 permitted images (JPEG/PNG/WebP, max 4 MB). Failed images can be retried or uploaded manually in the product editor.</small>
        </div>
      )}

      {preview && (
        <div className="ad-stack">
          <div className="ad-over">Preview · what we found (verify before publishing)</div>
          <div style={{ display: 'grid', gap: 8 }}>
            <div>
              <strong>Title:</strong> {preview.title || '—'}
            </div>
            <div>
              <strong>Price:</strong> {preview.pricePaise ? `₹${(preview.pricePaise / 100).toFixed(0)}` : '— (enter manually)'}{' '}
              {preview.compareAtPaise ? `(MRP ₹${(preview.compareAtPaise / 100).toFixed(0)} — unverified, confirm against supplier evidence)` : ''}
            </div>
            <div>
              <strong>Sizes:</strong> {(preview.sizes || []).join(', ') || '— (manual entry required — not fabricated)'}
            </div>
            <div>
              <strong>Highlights:</strong> {(preview.highlights || []).slice(0, 5).join(' • ') || '—'}
            </div>
            <div>
              <strong>Fabric/Pattern:</strong> {preview.fabric || '—'} {preview.pattern ? `· ${preview.pattern}` : ''} <span className="ad-muted">(if empty, verify manually — not invented)</span>
            </div>
            <div>
              <strong>Images:</strong> {preview.images?.length || 0} found{' '}
              {preview.images?.length ? `(will import up to ${Math.min(5, preview.images.length)}, Cloudflare R2 private bucket)` : ''}
            </div>
            {preview.images?.length ? (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {preview.images.slice(0, 5).map((u: string, i: number) => (
                  <img
                    key={i}
                    src={u}
                    alt=""
                    style={{ width: 80, height: 80, objectFit: 'cover', borderRadius: 6, border: '1px solid #ddd' }}
                  />
                ))}
              </div>
            ) : null}
            <div>
              <strong>Details:</strong>{' '}
              <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, background: '#f7f7f7', padding: 8, borderRadius: 6, maxHeight: 200, overflow: 'auto' }}>
                {JSON.stringify(preview.details || {}, null, 2)}
              </pre>
            </div>
            <div className="ad-muted" style={{ fontSize: 12 }}>
              Full description (draft will contain this):
              <br />
              <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, background: '#f7f7f7', padding: 8, borderRadius: 6, maxHeight: 260, overflow: 'auto' }}>
                {preview.description || ''}
              </pre>
            </div>
            {preview.correlationId && <small className="ad-muted">Correlation: {preview.correlationId}</small>}
          </div>
        </div>
      )}
      <p className="ad-muted" style={{ fontSize: 12 }}>
        The importer creates a <strong>draft</strong> in <code>/admin/products</code>. Edit pricing (sourcing cost, MRP verification, stock), fix images, verify garment facts, then publish. Nothing is published
        automatically. Customer reviews from Meesho are not imported.
      </p>
    </section>
  );
}
