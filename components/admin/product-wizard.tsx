'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Save, Upload, Plus, Trash2, Check, LoaderCircle, ImagePlus, Maximize2, ChevronDown, ChevronUp } from 'lucide-react';
import type { Draft, Photo, ProductRecord, Costs } from '@/lib/admin/models';
import { blankDraft, categoryValues } from '@/lib/admin/models';
import { asRef, draftIssues } from '@/lib/admin/rules';
import { uploadPhoto } from '@/lib/admin/actions';
import { Button, Confirm, Heading, InfoBox, Tag, useCommand, PanelHead } from './workbench';
import { PrivateImage } from './private-image';
import { Field, Select } from './workbench';
import { Modal } from '@/components/modal';
import { money } from '@/lib/shop';
import { attrs as attrKeys, attrNames } from '@/lib/admin/models';
import { Pricing } from './product-fields';

// ---------------------------------------------------------------------------
// Helpers: slug, SKU, variants
// ---------------------------------------------------------------------------
function slugify(s: string) {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

function generateProductSKU(title: string): string {
  const base = slugify(title).replace(/-/g, '').toUpperCase().slice(0, 8) || 'ITEM';
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 4).toUpperCase();
  return `PARA-${base}-${rand}`;
}

function variantSKU(productSKU: string, size: string): string {
  const cleanSize = size.replace(/\s+/g, '').toUpperCase();
  if (!productSKU) return `PARA-${cleanSize}-${crypto.randomUUID().slice(0, 3).toUpperCase()}`;
  return `${productSKU}-${cleanSize}`;
}

const DEFAULT_SIZES = ['S', 'M', 'L', 'XL', 'XXL', 'XXXL', '4XL', '5XL', 'Free Size'] as const;

// ---------------------------------------------------------------------------
// Image upload types
// ---------------------------------------------------------------------------
type PendingImage = {
  localId: string;
  file: File;
  src: string;
  alt: string;
  status: 'pending' | 'uploading' | 'success' | 'failed';
  error?: string;
  photo?: Photo;
};

type Step = 1 | 2 | 3 | 4;

// ---------------------------------------------------------------------------
// Wizard Component
// ---------------------------------------------------------------------------
export function ProductWizard({
  record,
  defaults,
  preview = false,
}: {
  preview?: boolean;
  record?: ProductRecord;
  defaults?: Costs;
}) {
  const router = useRouter();
  const cmd = useCommand();

  // Draft state — single source of truth for product
  const [draft, setDraft] = useState<Draft>(() => record?.draft ?? { ...blankDraft(), ...(defaults ? { costs: defaults } : {}) });
  const [dirty, setDirty] = useState(false);
  const [step, setStep] = useState<Step>(preview ? 4 : 1);
  const [confirm, setConfirm] = useState<'publish' | 'cancel' | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [issueStep, setIssueStep] = useState<Record<string, number>>({});

  // Slug/SKU dirty — track if user manually edited
  const [slugEdited, setSlugEdited] = useState(() => !!record?.draft.slug);
  const [skuEdited, setSkuEdited] = useState(() => !!record?.draft.sku);

  // Images: pending local previews kept in wizard state (not discarded on step change)
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const [zoom, setZoom] = useState<{ src: string; alt: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const objectUrls = useRef<Set<string>>(new Set());

  // Sizes: bulk stock, custom size input
  const [bulkStock, setBulkStock] = useState('');
  const [customSize, setCustomSize] = useState('');

  // Timings for performance reporting
  const saveStart = useRef<number>(0);

  useEffect(() => {
    return () => {
      for (const s of objectUrls.current) URL.revokeObjectURL(s);
    };
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const fn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', fn);
    return () => window.removeEventListener('beforeunload', fn);
  }, [dirty]);

  // Auto-generate slug/SKU from title
  const patchDraft = useCallback((p: Partial<Draft>) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, ...p }));
    setIssues([]);
  }, []);

  const handleTitleChange = useCallback((title: string) => {
    setDirty(true);
    setDraft((prev) => {
      const next: Draft = { ...prev, title, factsVerified: false };
      if (!slugEdited) next.slug = slugify(title);
      if (!skuEdited && !prev.sku) next.sku = generateProductSKU(title);
      // Update pending image alts that are still default/empty to use new title
      return next;
    });
    setIssues([]);
  }, [slugEdited, skuEdited]);

  const handleSlugChange = useCallback((slug: string) => {
    setSlugEdited(true);
    patchDraft({ slug });
  }, [patchDraft]);

  const handleSKUChange = useCallback((sku: string) => {
    setSkuEdited(true);
    patchDraft({ sku });
  }, [patchDraft]);

  // Ensure SKU exists for new products
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on mount
  useEffect(() => {
    if (!draft.sku && draft.title) {
      setDraft((prev) => ({ ...prev, sku: generateProductSKU(prev.title || 'Kurti') }));
    } else if (!draft.sku && !draft.title && !record) {
      // Generate initial SKU on mount for brand new draft
      setDraft((prev) => (prev.sku ? prev : { ...prev, sku: generateProductSKU('Kurti') }));
    }
  }, []); // only on mount

  // -------------------------------------------------------------------
  // Image handling
  // -------------------------------------------------------------------
  const addFiles = useCallback((files: FileList | File[]) => {
    const arr = Array.from(files);
    const remainingSlots = 20 - draft.images.length - pendingImages.length;
    if (arr.length > remainingSlots) {
      setIssues([`You can add ${remainingSlots} more image(s). Maximum 20 product images.`]);
      return;
    }
    const invalid = arr.find((f) => !['image/jpeg', 'image/png', 'image/webp', 'image/jpg'].includes(f.type) || !f.size || f.size > 4 * 1024 * 1024);
    if (invalid) {
      setIssues(['Choose JPEG, PNG or WebP images, each at most 4 MB.']);
      return;
    }
    const newOnes: PendingImage[] = arr.map((file) => {
      const src = URL.createObjectURL(file);
      objectUrls.current.add(src);
      return {
        localId: crypto.randomUUID(),
        file,
        src,
        alt: draft.title ? draft.title.slice(0, 120) : '',
        status: 'pending' as const,
      };
    });
    setPendingImages((prev) => [...prev, ...newOnes]);
    setIssues([]);
  }, [draft.images.length, pendingImages.length, draft.title]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
  }, [addFiles]);

  const uploadPending = useCallback(async (onlyFailed = false) => {
    const targets = pendingImages.filter((p) => (onlyFailed ? p.status === 'failed' : p.status === 'pending' || p.status === 'failed'));
    if (!targets.length) return;
    if (!draft.imageRights) {
      setIssues(['Confirm image rights before uploading.']);
      setIssueStep({ 'Image rights': 2 });
      return;
    }
    setUploading(true);
    setIssues([]);
    const t0 = performance.now();

    // Preserve order: map pendingImages index -> result slot
    // We'll upload with concurrency 3, but keep order via slots
    const CONCURRENCY = 3;
    const indices = pendingImages.map((p, i) => ({ p, i })).filter(({ p }) => (onlyFailed ? p.status === 'failed' : p.status === 'pending' || p.status === 'failed'));
    const slots: (Photo | null)[] = Array(pendingImages.length).fill(null);
    let cursor = 0;

    const runOne = async (pIdx: number, file: File, alt: string) => {
      setPendingImages((prev) => prev.map((x, j) => (j === pIdx ? { ...x, status: 'uploading' } : x)));
      try {
        const f = new FormData();
        f.set('purpose', 'product');
        f.set('rights', 'confirmed');
        f.set('file', file);
        const r = await uploadPhoto(f);
        if (!r.ok) {
          setPendingImages((prev) => prev.map((x, j) => (j === pIdx ? { ...x, status: 'failed', error: r.message } : x)));
          return;
        }
        const photo = { ...r.value, alt: alt || r.value.alt || draft.title.slice(0, 120) };
        slots[pIdx] = photo as Photo;
        setPendingImages((prev) => prev.map((x, j) => (j === pIdx ? { ...x, status: 'success', photo: photo as Photo } : x)));
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Upload failed';
        setPendingImages((prev) => prev.map((x, j) => (j === pIdx ? { ...x, status: 'failed', error: msg } : x)));
      }
    };

    // Bounded parallelism with order preservation (slots)
    const workers = Array.from({ length: Math.min(CONCURRENCY, indices.length) }, async () => {
      while (cursor < indices.length) {
        const cur = cursor++;
        const { p, i } = indices[cur];
        await runOne(i, p.file, p.alt);
      }
    });
    await Promise.all(workers);

    // Collect successful in original order
    const successful = slots.filter((x): x is Photo => x !== null);
    if (successful.length) {
      setDraft((prev) => ({ ...prev, images: [...prev.images, ...successful] }));
      // Remove successful from pending after a short delay to show success
      setTimeout(() => {
        setPendingImages((prev) => prev.filter((x) => x.status !== 'success'));
      }, 300);
      // Revoke blob urls for successful uploads
      for (const im of pendingImages) {
        if (slots[pendingImages.indexOf(im)]) {
          if (objectUrls.current.has(im.src)) {
            URL.revokeObjectURL(im.src);
            objectUrls.current.delete(im.src);
          }
        }
      }
    }
    const t1 = performance.now();
    // Log timing for measurement (p50/p95 can be aggregated externally)
    console.log(JSON.stringify({ metric: 'image-upload', count: targets.length, successful: successful.length, durationMs: Math.round(t1 - t0) }));
    setUploading(false);
  }, [pendingImages, draft.imageRights, draft.title]);

  const removePending = useCallback((localId: string) => {
    const p = pendingImages.find((x) => x.localId === localId);
    if (p && objectUrls.current.has(p.src)) {
      URL.revokeObjectURL(p.src);
      objectUrls.current.delete(p.src);
    }
    setPendingImages((prev) => prev.filter((x) => x.localId !== localId));
  }, [pendingImages]);

  const removeUploaded = useCallback((id: string) => {
    setDraft((prev) => ({ ...prev, images: prev.images.filter((x) => x.id !== id) }));
  }, []);

  const reorderUploaded = useCallback((from: number, to: number) => {
    setDraft((prev) => {
      const a = [...prev.images];
      a.splice(to, 0, ...a.splice(from, 1));
      return { ...prev, images: a };
    });
  }, []);

  const setMainImage = useCallback((idx: number) => {
    if (idx === 0) return;
    reorderUploaded(idx, 0);
  }, [reorderUploaded]);

  // -------------------------------------------------------------------
  // Sizes handling
  // -------------------------------------------------------------------
  const addSize = useCallback((sizeName: string) => {
    const size = sizeName.trim();
    if (!size) return;
    // Prevent duplicate size (case-insensitive + colour empty for now)
    const exists = draft.variants.some((v) => v.size.toLowerCase() === size.toLowerCase() && (v.colour || '').toLowerCase() === '');
    if (exists) {
      setIssues([`Size "${size}" is already added.`]);
      return;
    }
    if (draft.variants.length >= 40) {
      setIssues(['Maximum 40 variants reached.']);
      return;
    }
    const skuBase = draft.sku || generateProductSKU(draft.title || 'kurti');
    if (!draft.sku) {
      setDraft((prev) => ({ ...prev, sku: skuBase }));
    }
    const newVariant = {
      id: crypto.randomUUID(),
      size,
      sku: variantSKU(skuBase || draft.sku, size),
      stock: 0,
      enabled: true,
      colour: '',
      priceOverride: null as number | null,
    };
    setDraft((prev) => ({ ...prev, variants: [...prev.variants, newVariant as never] }));
    setIssues([]);
  }, [draft.variants, draft.sku, draft.title]);

  const removeVariant = useCallback((id: string) => {
    setDraft((prev) => ({ ...prev, variants: prev.variants.filter((v) => v.id !== id) }));
  }, []);

  const updateVariant = useCallback((id: string, patch: Partial<(typeof draft.variants)[number]>) => {
    setDraft((prev) => ({ ...prev, variants: prev.variants.map((v) => (v.id === id ? { ...v, ...patch } : v)) }));
  }, []);

  const applyBulkStock = useCallback(() => {
    const n = Number(bulkStock);
    if (!Number.isInteger(n) || n < 0 || n > 1000000) {
      setIssues(['Enter a valid whole stock quantity (0 - 1,000,000) for bulk apply.']);
      return;
    }
    setDraft((prev) => ({ ...prev, variants: prev.variants.map((v) => ({ ...v, stock: n })) }));
    setIssues([]);
  }, [bulkStock]);

  const addCustomSize = useCallback(() => {
    if (!customSize.trim()) {
      setIssues(['Enter a custom size name.']);
      return;
    }
    addSize(customSize.trim());
    setCustomSize('');
  }, [customSize, addSize]);

  // -------------------------------------------------------------------
  // Save / Publish
  // -------------------------------------------------------------------
  const validateBeforeSave = useCallback((intent: 'draft' | 'publish') => {
    const errs = draftIssues(draft, intent === 'publish');
    const stepMap: Record<string, number> = {};
    // Map errors to steps for actionable navigation
    for (const e of errs) {
      if (e.includes('title')) stepMap[e] = 1;
      else if (e.includes('slug') || e.includes('category') || e.includes('SKU') || e.includes('descriptions')) stepMap[e] = 1;
      else if (e.includes('fabric') || e.includes('colour') || e.includes('specifications')) stepMap[e] = 1;
      else if (e.includes('image') || e.includes('alt')) stepMap[e] = 2;
      else if (e.includes('selling price')) stepMap[e] = 1;
      else if (e.includes('variant') || e.includes('size') || e.includes('stock')) stepMap[e] = 3;
      else stepMap[e] = 4;
    }
    // Pending images check
    if (pendingImages.some((p) => p.status !== 'success')) {
      const pendingErr = `Image upload incomplete: ${pendingImages.filter((p) => p.status !== 'success').length} image(s) need uploading or removing before publishing.`;
      errs.push(pendingErr);
      stepMap[pendingErr] = 2;
    }
    setIssueStep(stepMap);
    return errs;
  }, [draft, pendingImages]);

  const save = useCallback(async (intent: 'draft' | 'publish' | 'update') => {
    // Pending local previews must be resolved before any save if intent is publish
    const needPublish = intent === 'publish';
    const errs = validateBeforeSave(needPublish ? 'publish' : 'draft');
    if (intent === 'draft' && pendingImages.length > 0 && pendingImages.some((p) => p.status === 'pending' || p.status === 'failed')) {
      errs.push('Upload or remove the selected local previews before saving.');
    }
    setIssues(errs);
    if (errs.length) return;

    // Disable duplicate submission via cmd.busy + local lock
    if (cmd.busy) return;
    saveStart.current = performance.now();
    const successMsg = intent === 'publish' ? 'Product published.' : 'Product saved.';
    const result = await cmd.run(
      { op: 'product.save', ref: record ? asRef(record) : null, draft, intent: intent === 'update' ? 'draft' : intent },
      successMsg,
      (v) => {
        const elapsed = Math.round(performance.now() - saveStart.current);
        console.log(JSON.stringify({ metric: 'product-save', intent, durationMs: elapsed, correlationId: v.eventId }));
        setDirty(false);
        setConfirm(null);
        router.replace(`/admin/products/${v.id}/edit`);
        router.refresh();
      },
    );
    if (!result) {
      // cmd.error already set
      const elapsed = Math.round(performance.now() - saveStart.current);
      console.error(JSON.stringify({ metric: 'product-save-failed', intent, durationMs: elapsed }));
    }
  }, [draft, pendingImages, record, cmd, router, validateBeforeSave]);

  // -------------------------------------------------------------------
  // Render helpers
  // -------------------------------------------------------------------
  const stepTitles = ['Product information', 'Product images', 'Sizes & stock', 'Review & publish'] as const;

  return (
    <>
      <Heading
        label="Catalogue / Product wizard"
        title={record ? 'Edit product' : 'New Kurti product'}
        description="Add a genuine Kurti listing in four quick steps. Only verified details are published."
      >
        <Tag value={record?.status ?? 'draft'}>{record ? undefined : 'New draft'}</Tag>
      </Heading>

      {/* Step indicator */}
      <nav className="ad-wizard-steps" aria-label="Product creation steps">
        {stepTitles.map((t, i) => {
          const n = (i + 1) as Step;
          const active = step === n;
          const done = step > n;
          return (
            <button
              key={t}
              type="button"
              aria-current={active ? 'step' : undefined}
              className={`ad-wizard-step ${active ? 'active' : ''} ${done ? 'done' : ''}`}
              onClick={() => setStep(n)}
            >
              <span className="ad-wizard-num">{done ? <Check size={14} /> : n}</span>
              <span className="ad-wizard-label">{t}</span>
            </button>
          );
        })}
      </nav>
      <div className="ad-wizard-progress" aria-hidden="true">
        <div style={{ width: `${(step / 4) * 100}%` }} />
      </div>

      {/* Step content */}
      <section className="ad-panel ad-wizard-panel">
        <PanelHead
          title={`Step ${step}: ${stepTitles[step - 1]}`}
          kicker={`Product wizard / 0${step}`}
        />

        {/* STEP 1 — Product information */}
        {step === 1 && (
          <div className="ad-stack">
            <div className="ad-formgrid">
              <Field
                wide
                required
                label="Product name"
                value={draft.title}
                onChange={handleTitleChange}
                placeholder="e.g. Women Rayon Anarkali Kurti"
              />
              <Field
                label="Product slug"
                value={draft.slug}
                onChange={handleSlugChange}
                hint="Lowercase, hyphen separated. Auto-generated, editable."
                placeholder="women-rayon-anarkali-kurti"
              />
              <Field
                label="Product SKU"
                value={draft.sku}
                onChange={handleSKUChange}
                hint="Unique PARADELLE SKU. Auto-generated, editable."
                placeholder="PARA-WOMENRAY-XXXX"
              />
              <Select
                label="Category"
                value={draft.category}
                options={[['', 'Choose category'], ...categoryValues]}
                onChange={(category) => patchDraft({ category: category as Draft['category'] })}
              />
              <Field
                label="Fabric"
                value={draft.attrs.fabric}
                onChange={(fabric) => patchDraft({ attrs: { ...draft.attrs, fabric }, factsVerified: false })}
                placeholder="e.g. Rayon, Cotton"
              />
              <Field
                label="Colour"
                value={draft.attrs.colour}
                onChange={(colour) => patchDraft({ attrs: { ...draft.attrs, colour }, factsVerified: false })}
                placeholder="e.g. Maroon, Ivory"
              />
              <Field
                label="Selling price (₹)"
                type="number"
                value={draft.pricePaise == null ? '' : draft.pricePaise / 100}
                onChange={(s) => patchDraft({ pricePaise: s.trim() === '' ? null : Math.round(Number(s) * 100) })}
                min={0}
                step="0.01"
                hint="Actual selling price customers will pay."
              />
              <Field
                wide
                label="Short description"
                type="textarea"
                value={draft.shortDescription}
                onChange={(shortDescription) => patchDraft({ shortDescription })}
                placeholder="One-line highlight for listings."
              />
              <Field
                wide
                label="Product description"
                type="textarea"
                value={draft.description}
                onChange={(description) => patchDraft({ description })}
                placeholder="Full verified description — fabric, feel, occasion, care."
              />
            </div>

            <details className="ad-disclose">
              <summary>Additional product details</summary>
              <div className="ad-formgrid" style={{ marginTop: '12px' }}>
                <Field label="Tags" value={draft.tags} onChange={(tags) => patchDraft({ tags })} hint="Separate with commas." />
                <Field label="SEO title" value={draft.seoTitle} onChange={(seoTitle) => patchDraft({ seoTitle })} />
                <Field
                  label="SEO description"
                  type="textarea"
                  value={draft.seoDescription}
                  onChange={(seoDescription) => patchDraft({ seoDescription })}
                />
                <Field
                  label="Supplier / source URL"
                  type="url"
                  value={draft.sourceUrl || ''}
                  onChange={(sourceUrl) => patchDraft({ sourceUrl })}
                  placeholder="https://www.meesho.com/…/p/xxxx"
                />
                <Field
                  label="Source price (₹)"
                  type="number"
                  value={draft.sourcePrice == null ? '' : (draft.sourcePrice as number) / 100}
                  onChange={(s) => patchDraft({ sourcePrice: s.trim() === '' ? null : Math.round(Number(s) * 100) })}
                  min={0}
                  step="0.01"
                />
                <Field
                  label="MRP (₹, optional)"
                  type="number"
                  value={draft.compareAt == null ? '' : (draft.compareAt as number) / 100}
                  onChange={(s) => patchDraft({ compareAt: s.trim() === '' ? null : Math.round(Number(s) * 100), mrpVerified: false })}
                  min={0}
                  step="0.01"
                />
                <label className="ad-check" style={{ gridColumn: '1 / -1' }}>
                  <input type="checkbox" checked={!!draft.mrpVerified} onChange={(e) => patchDraft({ mrpVerified: e.target.checked })} />
                  I verified MRP against garment or supplier evidence.
                </label>
                {/* Additional garment specs */}
                {attrKeys.filter((k) => !['fabric', 'colour'].includes(k)).map((k) => (
                  <Field
                    key={k}
                    label={attrNames[k]}
                    type={['care', 'measurements', 'specifications'].includes(k) ? 'textarea' : 'text'}
                    value={draft.attrs[k]}
                    onChange={(v) => patchDraft({ attrs: { ...draft.attrs, [k]: v }, factsVerified: false })}
                  />
                ))}
                <label className="ad-check">
                  <input type="checkbox" checked={!!draft.featured} onChange={(e) => patchDraft({ featured: e.target.checked })} />
                  Feature in collection
                </label>
                <label className="ad-check">
                  <input type="checkbox" checked={!!draft.bestseller} onChange={(e) => patchDraft({ bestseller: e.target.checked })} />
                  Bestseller — supported by sales
                </label>
                <label className="ad-check" style={{ gridColumn: '1 / -1' }}>
                  <input type="checkbox" checked={draft.factsVerified} onChange={(e) => patchDraft({ factsVerified: e.target.checked })} />
                  I have checked listing and specifications against authorised source.
                </label>
                <div style={{ gridColumn: '1 / -1', marginTop: '12px' }}>
                  <details className="ad-disclose">
                    <summary>Pricing & contribution</summary>
                    <div style={{ marginTop: '12px' }}>
                      <Pricing
                        value={draft.costs}
                        set={(costs) => patchDraft({ costs })}
                        price={draft.pricePaise}
                        setPrice={(pricePaise) => patchDraft({ pricePaise })}
                      />
                    </div>
                  </details>
                </div>
              </div>
            </details>
          </div>
        )}

        {/* STEP 2 — Product images */}
        {step === 2 && (
          <div className="ad-stack">
            <label className="ad-check">
              <input type="checkbox" checked={draft.imageRights} onChange={(e) => patchDraft({ imageRights: e.target.checked })} />
              The business has the right to use these images.
            </label>

            <section
              aria-label="Image drop zone"
              className={`ad-drop ${dragOver ? 'ad-drop-over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
            >
              <ImagePlus size={24} />
              <strong>Drag & drop product images here</strong>
              <small>or click to select multiple — JPEG, PNG or WebP, up to 4 MB each</small>
              <small>{draft.images.length + pendingImages.length} / 20 images</small>
              <input
                aria-label="Choose image files"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/jpg"
                multiple
                disabled={uploading}
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </section>

            {/* Pending previews */}
            {pendingImages.length > 0 && (
              <>
                <div className="ad-over">Local previews — {pendingImages.filter((p) => p.status !== 'success').length} pending</div>
                <div className="ad-mediagrid">
                  {pendingImages.map((p) => (
                    <div className="ad-photocard" key={p.localId} style={{ opacity: p.status === 'success' ? 0.6 : 1 }}>
                      <button type="button" className="ad-photozoom" aria-label="Preview selected image" onClick={() => setZoom(p)}>
                        <PrivateImage alt={p.alt || 'Selected preview'} src={p.src} />
                        <Maximize2 size={15} />
                      </button>
                      {p.status === 'uploading' && <span className="ad-tag" style={{ background: '#e8eef0' }}><LoaderCircle size={12} className="ad-spin" /> Uploading</span>}
                      {p.status === 'success' && <span className="ad-tag ad-tag-published"><Check size={12} /> Uploaded</span>}
                      {p.status === 'failed' && <InfoBox error>{p.error || 'Upload failed'}</InfoBox>}
                      {p.status === 'pending' && <span className="ad-tag">Pending</span>}
                      <Field label="Alt text" value={p.alt} onChange={(alt) => setPendingImages((prev) => prev.map((x) => x.localId === p.localId ? { ...x, alt } : x))} placeholder={draft.title.slice(0, 60)} />
                      <div className="ad-row">
                        <button type="button" className="ad-textlink" disabled={uploading} onClick={() => removePending(p.localId)}>
                          Remove
                        </button>
                        {p.status === 'failed' && (
                          <button type="button" className="ad-textlink" onClick={() => uploadPending(true)}>Retry</button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="ad-row">
                  <Button
                    busy={uploading}
                    disabled={!pendingImages.some((p) => p.status === 'pending' || p.status === 'failed')}
                    onClick={() => uploadPending(false)}
                  >
                    <Upload size={14} />
                    {pendingImages.some((p) => p.status === 'failed') ? 'Retry failed uploads' : 'Upload to R2'}
                  </Button>
                  {pendingImages.some((p) => p.status === 'failed') && (
                    <span className="ad-muted" style={{ fontSize: '12px' }}>{pendingImages.filter((p) => p.status === 'failed').length} failed — fix and retry, or remove</span>
                  )}
                </div>
              </>
            )}

            {/* Uploaded images */}
            {draft.images.length > 0 && (
              <>
                <div className="ad-over">Uploaded images — {draft.images.length} · first is main</div>
                <div className="ad-mediagrid">
                  {draft.images.map((ph, i) => (
                    <div className="ad-photocard" key={ph.id}>
                      <button type="button" className="ad-photozoom" aria-label={`Preview image ${i + 1}`} onClick={() => setZoom(ph)}>
                        <PrivateImage src={ph.src} alt={ph.alt || draft.title} width={ph.width} height={ph.height} />
                        <Maximize2 size={14} />
                      </button>
                      <strong>{i === 0 ? 'Main image ★' : `Image ${i + 1}`}</strong>
                      <Field
                        label="Alt text"
                        value={ph.alt}
                        onChange={(alt) => setDraft((prev) => ({ ...prev, images: prev.images.map((x) => x.id === ph.id ? { ...x, alt } : x) }))}
                        placeholder={draft.title.slice(0, 60)}
                      />
                      <div className="ad-row" style={{ gap: '6px' }}>
                        {i > 0 && (
                          <button className="ad-textlink" type="button" onClick={() => setMainImage(i)}>
                            Set main
                          </button>
                        )}
                        <button className="ad-icon" type="button" disabled={i === 0} aria-label={`Move ${i + 1} up`} onClick={() => reorderUploaded(i, i - 1)}>
                          <ChevronUp size={14} />
                        </button>
                        <button className="ad-icon" type="button" disabled={i === draft.images.length - 1} aria-label={`Move ${i + 1} down`} onClick={() => reorderUploaded(i, i + 1)}>
                          <ChevronDown size={14} />
                        </button>
                        <button className="ad-icon" type="button" aria-label={`Remove image ${i + 1}`} onClick={() => removeUploaded(ph.id)}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {!draft.images.length && !pendingImages.length && (
              <InfoBox>No product images yet. Add at least one rights-cleared image with alt text before publishing.</InfoBox>
            )}
            {zoom && (
              <Modal title="Image preview" mode="gallery" close={() => setZoom(null)}>
                <PrivateImage className="ad-fullphoto" src={zoom.src} alt={zoom.alt || 'Preview'} />
              </Modal>
            )}
          </div>
        )}

        {/* STEP 3 — Sizes & stock */}
        {step === 3 && (
          <div className="ad-stack">
            <p className="ad-muted">Stock is per size. Click + to add a size variant. Stock defaults to 0 until you enter quantity.</p>

            <div className="ad-size-chips">
              {DEFAULT_SIZES.map((sz) => {
                const added = draft.variants.some((v) => v.size === sz);
                return (
                  <button
                    key={sz}
                    type="button"
                    className={`ad-size-chip ${added ? 'added' : ''}`}
                    disabled={added}
                    aria-label={`Add size ${sz}`}
                    onClick={() => addSize(sz)}
                  >
                    <span>{sz}</span>
                    <i className="ad-size-plus"><Plus size={13} /></i>
                  </button>
                );
              })}
            </div>

            <div className="ad-row" style={{ gap: '8px', alignItems: 'flex-end' }}>
              <Field label="Add custom size" value={customSize} onChange={setCustomSize} placeholder="e.g. 3XL, XXS" />
              <Button secondary onClick={addCustomSize}><Plus size={14} /> Add custom size</Button>
            </div>

            {draft.variants.length > 0 && (
              <div className="ad-row" style={{ gap: '8px', alignItems: 'flex-end' }}>
                <Field label="Bulk stock for all sizes" type="number" value={bulkStock} onChange={setBulkStock} placeholder="e.g. 50" min={0} />
                <Button secondary onClick={applyBulkStock}>Apply to all</Button>
                <small className="ad-muted">You can override individual sizes after.</small>
              </div>
            )}

            {!draft.variants.length ? (
              <InfoBox>Add sizes using the + chips above. Each size gets a unique variant SKU automatically.</InfoBox>
            ) : (
              <div className="ad-table-wrap">
                <table className="ad-table">
                  <thead>
                    <tr>
                      <th>Size</th>
                      <th>Variant SKU</th>
                      <th>Stock</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {draft.variants.map((v) => (
                      <tr key={v.id}>
                        <td data-label="Size"><strong>{v.size || '(no size)'}</strong></td>
                        <td data-label="Variant SKU">
                          <input
                            aria-label={`Variant SKU for ${v.size}`}
                            value={v.sku}
                            onChange={(e) => updateVariant(v.id, { sku: e.target.value })}
                            className="ad-inline-input"
                            style={{ minWidth: '140px', border: '1px solid #cfc6ba', borderRadius: '4px', padding: '4px 6px', fontSize: '12px' }}
                          />
                        </td>
                        <td data-label="Stock">
                          <input
                            aria-label={`Stock for ${v.size}`}
                            type="number"
                            min={0}
                            max={1000000}
                            value={v.stock}
                            onChange={(e) => updateVariant(v.id, { stock: Math.max(0, Number(e.target.value) || 0) })}
                            style={{ width: '70px', border: '1px solid #cfc6ba', borderRadius: '4px', padding: '4px 6px', fontSize: '12px' }}
                          />
                        </td>
                        <td data-label="Status">
                          <label className="ad-check" style={{ minHeight: 'auto' }}>
                            <input type="checkbox" checked={v.enabled} onChange={(e) => updateVariant(v.id, { enabled: e.target.checked })} />
                            {v.enabled ? 'Enabled' : 'Disabled'}
                          </label>
                        </td>
                        <td data-label="Action">
                          <button type="button" className="ad-textlink ad-dangertext" onClick={() => removeVariant(v.id)}>Remove</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {/* Advanced per variant */}
                <div className="ad-variant-advanced">
                  {draft.variants.map((v) => (
                    <details key={v.id} className="ad-disclose">
                      <summary>Advanced: {v.size} — colour & price override</summary>
                      <div className="ad-formgrid" style={{ marginTop: '10px' }}>
                        <Field label="Variant colour override" value={v.colour || ''} onChange={(colour) => updateVariant(v.id, { colour })} placeholder="Leave blank to use product colour" />
                        <Field
                          label="Price override (₹)"
                          type="number"
                          value={v.priceOverride == null ? '' : (v.priceOverride as number) / 100}
                          onChange={(s) => updateVariant(v.id, { priceOverride: s.trim() === '' ? null : Math.round(Number(s) * 100) })}
                          min={0}
                          step="0.01"
                          hint="Leave blank to use selling price."
                        />
                      </div>
                    </details>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* STEP 4 — Review & publish */}
        {step === 4 && (
          <div className="ad-stack">
            <div className="ad-review-grid">
              <div className="ad-review-main">
                {draft.images[0] ? (
                  <div className="ad-review-image">
                    <PrivateImage src={draft.images[0].src} alt={draft.images[0].alt || draft.title} width={draft.images[0].width} height={draft.images[0].height} />
                    {draft.images.length > 1 && <small>+{draft.images.length - 1} more image(s)</small>}
                  </div>
                ) : (
                  <div className="ad-empty compact"><ImagePlus size={20} /><p>No main image</p></div>
                )}
              </div>
              <div className="ad-review-details">
                <h3>{draft.title || 'Title not entered'}</h3>
                {draft.sku && <p className="ad-muted">SKU: {draft.sku} · Slug: {draft.slug || '—'}</p>}
                <dl className="ad-dl" style={{ marginTop: '12px' }}>
                  <div><dt>Category</dt><dd>{draft.category || '—'}</dd></div>
                  <div><dt>Fabric</dt><dd>{draft.attrs.fabric || '—'}</dd></div>
                  <div><dt>Colour</dt><dd>{draft.attrs.colour || '—'}</dd></div>
                  <div><dt>Selling price</dt><dd>{draft.pricePaise != null ? money(draft.pricePaise) : '—'}</dd></div>
                  <div><dt>Short description</dt><dd>{draft.shortDescription || '—'}</dd></div>
                  <div><dt>Full description</dt><dd style={{ whiteSpace: 'pre-line' }}>{draft.description || '—'}</dd></div>
                </dl>
                <div style={{ marginTop: '12px' }}>
                  <div className="ad-over">Sizes & stock</div>
                  {draft.variants.length ? (
                    <ul style={{ fontSize: '12px', marginTop: '6px', listStyle: 'disc', paddingLeft: '18px' }}>
                      {draft.variants.map((v) => (
                        <li key={v.id}>{v.size}: {v.stock} in stock · {v.enabled ? 'Enabled' : 'Disabled'} · {v.sku || 'no SKU'}</li>
                      ))}
                    </ul>
                  ) : <p className="ad-muted">No sizes selected.</p>}
                </div>
                {draft.images.length > 1 && (
                  <div style={{ marginTop: '12px' }}>
                    <div className="ad-over">All images</div>
                    <div className="ad-mediagrid" style={{ marginTop: '8px' }}>
                      {draft.images.map((im) => (
                        <div key={im.id} style={{ border: '1px solid var(--ad-line)', borderRadius: '6px', overflow: 'hidden', padding: '4px' }}>
                          <PrivateImage src={im.src} alt={im.alt} width={im.width} height={im.height} style={{ width: '100%', aspectRatio: '1', objectFit: 'contain' }} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Validation messages */}
      {issues.length > 0 && (
        <InfoBox error>
          <strong>Check before continuing</strong>
          <ul>
            {issues.map((e) => (
              <li key={e}>
                {e}{' '}
                {issueStep[e] && issueStep[e] !== step && (
                  <button type="button" className="ad-textlink" style={{ fontSize: '12px', marginLeft: '6px' }} onClick={() => setStep(issueStep[e] as Step)}>
                    Go to step {issueStep[e]} →
                  </button>
                )}
              </li>
            ))}
          </ul>
        </InfoBox>
      )}
      {cmd.error && <InfoBox error>{cmd.error}</InfoBox>}

      {/* Wizard footer */}
      <div className="ad-actionbar ad-wizard-foot">
        <button type="button" className="ad-textlink" onClick={() => (dirty ? setConfirm('cancel') : router.push('/admin/products'))}>
          <ArrowLeft size={15} /> Back to products
        </button>
        <div className="ad-row">
          {step > 1 && (
            <Button secondary onClick={() => setStep((s) => Math.max(1, s - 1) as Step)}>← Back</Button>
          )}
          {step < 4 ? (
            <Button onClick={() => setStep((s) => Math.min(4, s + 1) as Step)}>Continue →</Button>
          ) : (
            <>
              <Button secondary busy={cmd.busy} onClick={() => save(record?.status === 'published' ? 'update' : 'draft')}>
                <Save size={15} /> {record?.status === 'published' ? 'Save changes' : 'Save as draft'}
              </Button>
              {record?.status !== 'published' && (
                <Button
                  disabled={cmd.busy}
                  onClick={() => {
                    const e = validateBeforeSave('publish');
                    setIssues(e);
                    if (!e.length) setConfirm('publish');
                  }}
                >
                  Publish product
                </Button>
              )}
              {record?.status === 'published' && (
                <Button
                  disabled={cmd.busy}
                  onClick={() => {
                    const e = validateBeforeSave('publish');
                    setIssues(e);
                    if (!e.length) setConfirm('publish');
                  }}
                >
                  Update & publish
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {confirm && (
        <Confirm
          title={confirm === 'publish' ? 'Publish this product?' : 'Discard unsaved changes?'}
          body={confirm === 'publish' ? 'The verified listing will become visible on the storefront.' : 'Leaving will discard local edits. Saved records are not affected.'}
          confirm={confirm === 'publish' ? 'Confirm publication' : 'Discard and leave'}
          danger={confirm === 'cancel'}
          close={() => setConfirm(null)}
          busy={cmd.busy}
          error={cmd.error}
          onConfirm={() => (confirm === 'publish' ? void save('publish') : router.push('/admin/products'))}
        />
      )}
    </>
  );
}
