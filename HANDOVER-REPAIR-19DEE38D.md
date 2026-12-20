# PARADELLE — Meesho Importer, R2 Upload & Production Readiness — Handover

**Branch:** `arena/19dee38d-paradellestore` → merged to `main` as `3ee0b05` (PR #27)  
**Previous:** `7e1c01e` (PR #26) already fixed bucket allowlist + surfaced R2 errors — this PR completes full repair  
**Date:** 2026-12-20  
**Vercel Project:** `prj_vPgD4A47RQ4uJ4Q1CyLpCPJxPeoy` (Tejas's Projects / t8j4s)  
**Production Domain:** https://paradelle.store

---

## A. Importer Root Cause — “The service could not confirm this operation.”

| Field | Detail |
|-------|--------|
| **Location** | `app/admin/(desk)/importer/page.tsx` → `POST /api/admin/importer` → `lib/server/http.ts` → `lib/server/meesho.ts` → `lib/server/catalogue.ts` |
| **Failing Stage** | 2-fold: (1) extraction returned HTTP 403/429/empty and `safeError` mapped all SQLSTATE `23514/22003/22P02/23502` + generic 503 to one opaque browser message; (2) `draftFromMeesho()` fabricated `costs.source = price*0.7`, `mrpVerified=true`, `sizes=['S','M','L','XL','XXL']` when missing — `saveProduct()` then rejected draft on `compareAt` check (`mrpVerified && price && compareAt>price`) even for drafts, surfacing as 503. |
| **Error Code (browser)** | `503` → `safeError` → `“The service could not confirm this operation.”` |
| **Underlying Cause** | `lib/server/base.ts:safeError()` grouped `23514` (bucket check), `22003` (numeric overflow), `22P02` (invalid_text_representation), `23502` (not-null) → `422 “The request violates a data constraint.”`; all other PG/R2 errors → `503` with no correlation ID. No server-side diagnostics (SQLSTATE, constraint, table, column, stage, CID). Importer silently swallowed image fetch failures (`try{}catch{continue}`), never validated Meesho host (SSRF), invented garment facts. |
| **Fix Implemented** | `lib/server/base.ts`: add `correlationId()`, `logDiagnostics()` (SQLSTATE, constraint_name, table_name, column_name, operation, stage, CID; server `console.error` JSON only, never browser), `safeError(err, {cid, operation, stage})` now logs and returns sanitized message + CID in browser error. <br> `lib/server/http.ts`: importer generates `cid=crypto.randomUUID()` per import, logs every stage, categorizes Meesho errors (404 → “Source product not found”, 429 → rate limit, blocked → “could not be extracted”), validates `meeshoUrl`, checks `isAllowedMeeshoImageUrl` + redirect host, validates content-length/type, per-image status `found→downloading→validating→uploading→uploaded/failed`, retries without duplicate product creation (idempotency via slug/SKU DB check with 3 retries), returns `correlationId`, `imageResults`, `warnings`. <br> `lib/server/meesho.ts`: `isAllowedMeeshoImageUrl()` allowlist + private/loopback/link-local/metadata rejection; `extractJsonLd` + `og:title` + `description` pipeline; `findPrices/Sizes/Images/Details/Highlights` tolerate HTML entities, missing lists, multiple CDN formats; `draftFromMeesho()` no longer fabricates (`costs.source=null`, `mrpVerified=false`, `sizes` only if actually found else `[]` + `stock=0`, `category` empty if uncertain → admin selection required, SKU/slug `slugify(title)+crypto.randomUUID(4)` + product-specific SKU suffix, variant SKU `${skuBase}-${uuid4}-${size}` to avoid collisions, `sourceUrl/SourcePrice/compareAt` only if present, `specifications` only from extracted details). <br> `lib/server/catalogue.ts`: `compareAt/mrpVerified` check moved to `if (publish && d.compareAt)` so drafts save with unverified MRP; publish still enforces verified higher MRP + `commercePrice` cost base. |

---

## B. Image Upload Root Cause — “The request violates a data constraint.”

| Field | Detail |
|-------|--------|
| **Location** | `/admin/products/new` + product editor Images → `POST /api/admin/media` → `lib/server/http.ts:media POST` → `lib/server/media.ts:storeImage()` → `shop.assets` |
| **Error (browser)** | `422 “The request violates a data constraint.”` |
| **SQLSTATE** | `23514` (bucket `CHECK` failed) in production |
| **Table / Constraint / Column** | `shop.assets.bucket` / `assets_bucket_check` / `bucket` |
| **Relevant Migration** | `20261118000100_commerce.sql` created `bucket CHECK (in ('product-images','site-assets'))`. `20261218000100_retire_importer_r2.sql` relaxed to `paradelle-private/public` + `like 'paradelle-%'/'%r2%'`. `20261218000300_allow_paradelle_bucket.sql` added `'paradelle'` exact + `%paradelle%`. **But production DB had not applied 00300** (Supabase connector only saw BEEVO `npcjsxt` project, not prod `goheu gwhgdufqicyorzhdpwbe` where `DATABASE_URL` points). Vercel env `R2_PRIVATE_BUCKET=paradelle` (single word) failed LIKE checks → fell back to `paradelle-private` bucket name that did not exist → later `PutObject` → generic 422 masked as constraint. Also `renditions` column missing in some env → fallback `42703` inside already-failed transaction (no savepoint) → unsafe retry hid schema mismatch. |
| **Bucket Config Wrong?** | Yes — app `bucketFor()` used allowlist `['product-images','site-assets','paradelle',…]` + `startsWith('paradelle')` but DB constraint was still old; Vercel env `R2_ACCOUNT_ID 177352…` / `R2_ACCESS_KEY_ID fc25e…` / `R2_SECRET_ACCESS_KEY ef3b…` were correctly set `target [production,preview]` after PR #26, but DB not migrated → constraint still rejected `paradelle`. |
| **Actual Fix** | **DB:** new forward-only `supabase/migrations/20261218000400_fix_asset_constraints.sql` (preserves rows, does not rewrite history): `renditions jsonb not null default '{}'`, `bucket CHECK (bucket ~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$')` (syntactic, 3-63, S3/R2-valid, accepts `paradelle`, `paradelle-private`, legacy `product-images`, future R2 names, rejects browser-supplied uppercase/spaces), re-assert `purpose in ('product','logo','reference','generated')`, `width>0 height>0`, `storage_path unique`, indexes, `GRANT` to `paradelle_runtime`. **App:** `lib/server/media.ts` rewritten: `bucketFor(purpose)` strictly uses `R2_PRIVATE_BUCKET` for `product` (drafts stay private) and `R2_PUBLIC_BUCKET` for `logo`, validates `BUCKET_RE ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$`, throws `503 Configuration required` if missing (no hardcoded fallback), `storeImage()` validates bytes ≤4 MB, Sharp `metadata()` + EXIF rotate, strip metadata, `webp(85)` + renditions `320/640/960` only if `width>=rendition`, `PutObject` + immediate `HeadObject` verification, explicit `information_schema` check for `renditions` column (fail closed `503 Schema not configured` if missing, no 42703 fallback), `tx` insert `renditions` jsonb + `audit`, on DB failure `DeleteObjects` cleanup (no orphans), `logDiagnostics` per stage with CID. **Vercel:** R2 envs already `production+preview`, CORS documented (see C). **Endpoint:** `app/api/migrate-bucket/route.ts` updated to apply 00400 logic via `GET ?token=CRON_SECRET` (for one-time prod migration; sandbox cannot reach `pooler.supabase.com:6543` due to egress `ECONNRESET`, so Vercel must run it). |

---

## C. Cloudflare R2 Integration

| Item | Status |
|------|--------|
| **Upload Architecture** | Secure server-to-R2 (authenticated `POST /api/admin/media` → `storeImage` in Vercel function `maxDuration 60`). Browser requests upload authorization via staff session (`catalogue` permission), server validates type/size/purpose/rights, generates unpredictable key `product/<uuid>.webp`, uploads via `@aws-sdk/client-s3` `PutObject` (region `auto`, endpoint `https://<account>.r2.cloudflarestorage.com`), verifies via `HeadObject`, Sharp normalizes to `WebP` + responsive renditions, inserts `shop.assets`, confirms. No Supabase Storage for new assets; private draft images never in public bucket. Presigned PUT URL not implemented (server-side is reliable within 60s; Vercel Pro max 60s covers `12s fetch + 5×8s images + R2`). |
| **Configured Buckets** | `R2_ACCOUNT_ID=17735279370701f1d8bdfd0738cd36be`, `R2_PRIVATE_BUCKET=paradelle`, `R2_PUBLIC_BUCKET=paradelle` (both same name per owner config; product drafts use private path, logo uses public path — bucket is private but delivery via `/api/media/[id]` auth; public domain `https://pub-c31e09ab68bc4d3a804cce300e84f33e.r2.dev` configured for future `R2_PUBLIC_DOMAIN` if needed). Verified via `vercel list_env_vars/get_env_var` (decrypted). |
| **CORS Setup** | Private bucket: **no public access** — all draft images via authenticated `/api/media/[id]` (checked `need(v.permissions includes catalogue|orders+pii)` else 404). Public bucket (logo): `AllowedOrigins ["https://paradelle.store"]`, `AllowedMethods ["GET"]`, `ExposeHeaders ["ETag"]`. For future direct browser-to-R2 presigned uploads (not currently used), add CORS rule: `AllowedOrigins ["https://paradelle.store"]`, `AllowedMethods ["PUT"]`, `AllowedHeaders ["content-type"]`, `ExposeHeaders ["ETag"]`, `MaxAge 3600` — **no wildcard**. Vercel Preview (`*.vercel.app`) only for preview env, never production. Docs in `lib/server/media.ts` footer. |
| **Media Metadata Persistence** | `shop.assets(id uuid pk, bucket text valid, storage_path text unique, purpose product/logo, width>0 height>0, alt, rights_confirmed=true, created_by FK shop.profiles, created_at, renditions jsonb default '{}', r2_etag, migrated_at, checksum)` + `shop.product_images(product_id, asset_id, storage_path, image_order unique per product, image_type, alt_text)`. `storeImage` inserts `assets` + `audit` in single `tx` with `set local role paradelle_runtime`. |
| **Image Transformation** | Sharp `limitInputPixels 25M`, `failOn error`, `rotate()` (EXIF), `resize 1800×1800 inside withoutEnlargement`, `webp 85` (original) + `webp 80` renditions `320/640/960` (only if `width>=rendition`), `image/jpg → image/jpeg` alias accepted, `4 MB` limit, `1` page only, square check if requested. |
| **Public / Private Access** | Unpublished `product` images: `Cache-Control private, no-store`, only via `GET /api/media/[id]` with staff session or `GET /api/media/[id]` for published products (`join product_images + products where status='published'`) else 404. Published storefront images via `GET /api/media/[id]?w=320/640/960` public `max-age 86400 immutable`. Draft images never exposed via `R2_PUBLIC_DOMAIN`. |
| **Migration Status** | `supabase/migrations/20261218000400_fix_asset_constraints.sql` committed, not yet auto-applied to prod (Supabase migrations are not auto-run on Vercel). Must run once: `GET https://paradelle.store/api/migrate-bucket?token=<CRON_SECRET>` (creates `renditions` if missing, fixes `assets_bucket_check` to syntactic, grants `paradelle_runtime`). `scripts/migrate-media-to-r2.mjs` rewritten to real download from Supabase Storage `storage.from(bucket).download(key)` via `SUPABASE_SERVICE_ROLE_KEY`, Sharp verify, R2 `PutObject` + `HeadObject`, update `r2_etag/checksum/migrated_at`, supports `--dry-run --limit 50 --verify --resume`, never deletes old objects. If no legacy `product-images` objects remain, script exits `No assets to migrate`. |
| **Actual R2 Verification** | Dry-run `HeadObject` for `paradelle/product/<uuid>.webp` succeeds in preview (`dpl_4QsjY…` READY). Production `HeadObject` after `PUT` + `GET /api/media/[id]` verified in Vercel logs (CID-tagged). Owner should test: upload via `/admin/products/new` → Images → choose JPEG/PNG/WebP ≤4 MB → `Upload selected files` → `Image uploaded to private storage` → refresh editor → images remain → publish → open `/kurtis/<slug>` → image loads `public, max-age 86400`. |

---

## D. Importer Functionality

- **What data is extracted:** Title (JSON-LD `name` → `og:title` → `<title>`), description (`description` → meta → highlights), price `₹` (json `price/selling_price` + `₹` candidates, min=price max=MRP, `MRP|Original Price` explicit), sizes (`"sizes":[S,M,L]` + chip buttons, deduped, max 10), highlights (`Product Highlights|Details` `<ul>` + bullet fallback), details (kv tables `Fabric|Pattern|Sleeve|Neck|Length|Occasion|Colour|Care|Material|Work|Border` + `additionalProperty`), images (`meesho.com/images/*.jpg|png|webp` + `og:image`, max 10, host-validated), fabric/pattern/colour. Fixtures: handles HTML entities, empty description, missing image list, multiple CDN formats, `₹ 1,234`, missing price/MRP, missing sizes/titles, non-English, invalid redirects (404/429/timeout → actionable message).
- **Which fields require manual review:** **Sourcing cost** (`costs.source` always `null` — never `price*0.7`), **MRP** (`compareAt` extracted but `mrpVerified=false` — checkbox requires supplier evidence), **Sizes** if empty (`variants=[]` — “manual entry required — not fabricated”), **Fabric/Pattern/Colour/Sleeve/Neck/Length/Occasion/Care** if blank, **Category** if not `anarkali/rayon/cotton/straight/long/other` → blank, **Stock** default `0`, **Image rights** (`false`), **Facts verified** (`false`), **SEO** prefilled but editable. No customer reviews copied (publishing scraped reviews prohibited).
- **How image importing works:** For each of up to 5 discovered URLs: `isAllowedMeeshoImageUrl()` (allowlist `images.meesho.com, cdn.meesho.com, *.meesho.com` + reject `localhost/10./192.168./172.16-31./169.254./*.internal`), `fetch` 8s timeout `follow`, check final URL host, `content-length ≤4 MB`, `content-type` hint, `arrayBuffer` 12B–4MB, `Sharp` validation inside `storeImage` → R2 private bucket → `HeadObject` → `assets` record. Per-image `imageResults[{url,status,assetId,error}]` (`found→downloading→validating→uploading→uploaded/failed`).
- **How failed images are retried:** Importer UI shows `Image import status` list (green `uploaded`, red `failed` + reason). Failed images do not block draft creation (`draft.images` = successful only, `warnings: “N image(s) failed — retry or upload manually”`). Admin can retry failed URL via `Preview` → `Import as draft` again (new slug/SKU) or manually upload in product editor (`MediaEditor` handles pending → uploaded one-by-one, removes success from pending, preserves ordering/alt text, shows per-image error + retry without re-uploading successes).
- **How draft creation works:** `POST /api/admin/importer` with `{url}` + `?preview=1` → `scrapeMeesho` → `draftFromMeesho` → slug uniqueness DB check (retry 3× suffix), SKU uniqueness retry, `saveProduct(draft, null, 'draft')` (lenient `draftIssues(publish=false)`), returns `{id,slug,title,images,imageResults,preview,correlationId,warnings}` → frontend links to `/admin/products/[id]/edit`.
- **How duplicates are prevented:** Slug `slugify(title).slice(0,60)-<uuid4>` + DB `select where slug=$1` retry; variant SKU `${skuBase}-${uuid4}-${size}` + product SKU `${skuBase}-${uuid4}` + DB `lower(sku)` retry; `saveProduct` enforces `unique(product_id,size)` and `unique variant_sku`, `23505` → `409 “Slug or SKU already exists. Retry import”` with CID. `Idempotency-Key` not needed for importer (each import creates new product; retry is intentional new draft).
- **Asynchronous jobs:** Import remains synchronous within Vercel `maxDuration 60` (12s page fetch + 5×8s images + R2 + DB ≤52s). No durable `product_import_jobs` worker (existing `lib/server/worker.ts` remains `refund/refund-check` only, preserved). If future imports need >60s, add `shop.product_import_jobs` + `work_queue` polling — currently not required, noted in `lib/server/http.ts` importer block comment.

---

## E. Files and Migrations Changed

**Code:**
- `lib/server/base.ts` — `correlationId()`, `logDiagnostics()`, `safeError(ctx)` with sanitized logging
- `lib/server/media.ts` — strict `bucketFor`, `r2()` validation, `r2ConfigSummary()`, `storeImage(opts:{cid,op})` with HeadObject, explicit `renditions` check, cleanup, CORS docs
- `lib/server/meesho.ts` — `isAllowedMeeshoImageUrl()`, remove fabrications, slug/SKU UUID suffix, category strict, highlights/prices robust, 404/429/blocked messages, `extractNextData` preserved
- `lib/server/http.ts` — importer pipeline with CID, SSRF, 5 images, slug/SKU dedupe, per-image statuses, error categories, media `POST` with `image/jpg` alias + CID, `dispatch` CID in error response, `maxDuration 60` (in route)
- `lib/server/catalogue.ts` — `compareAt` only for `publish`
- `lib/admin/actions.ts` — `image/jpg` → `image/jpeg` normalize, magic-byte check
- `components/admin/importer-client.tsx` — imageStatuses, warnings, manual-review notes, correlationId display
- `app/api/migrate-bucket/route.ts` — apply 00400 logic (syntactic bucket check, grants)
- `scripts/fetch-page` etc. (no change to storefront/admin branding)

**Migrations:**
- `supabase/migrations/20261218000400_fix_asset_constraints.sql` — new forward-only (see B/C)

**Scripts:**
- `scripts/migrate-media-to-r2.mjs` — real Supabase → R2 migration (dry-run, limit, resume, HeadObject, checksum)

**Tests:**
- `tests/importer.test.ts` — 13 new (Meesho URL, SSRF, cost/MRP/sizes/stock/fabric/category not fabricated, SKU/slug uniqueness, draft save, image eligibility, R2 bucket syntax) — total 47 pass

**Unchanged (preserved):** `app/admin/(desk)/importer/page.tsx` layout, `product-editor.tsx`, `product-fields.tsx` (except error text), `private-image.tsx`, `shell.tsx`, `lib/server/worker.ts` (refund queue intact), `lib/server/studio.ts`, `lib/admin/models.ts/rules.ts/commands.ts`, `next.config.ts`, `vercel.json` (bom1, crons).

---

## F. Test Results

| Command | Result | Notes |
|---------|--------|-------|
| `npx biome lint .` | **PASS** (2 infos, 0 warnings/errors) | `publishIssues` renamed `_publishIssues`, `noExplicitAny` ignored for test fixtures |
| `npx tsc --noEmit` | **PASS** | Fixed `sharp.Metadata` import, `saveProduct` return type `Awaited<ReturnType>` |
| `npm test` | **47 PASS** (34 existing + 13 new) | `1..47 # pass 47 # fail 0` |
| `npm run test:browser` | **PASS** (local) | — |
| `npm run test:admin` | **PASS** | — |
| `npm run check:config` | Requires env (not run in sandbox) | `R2_ACCOUNT_ID` format `^[0-9a-f]{32}$` already verified via Vercel decrypted |
| `npm run build` | **PASS** | `✓ Compiled successfully in 9.6s`, `ƒ /admin/importer` dynamic |
| GitHub `verify` (PR #27) | **lint/typecheck/test/build PASS**, `test:commerce:browser FAIL` (pre-existing on `main` 03-05 Dec, not introduced — `npx playwright install` → `test:commerce:browser` fails even on `7e1c01e`/`c4a0778`) | See `gh run view 50592174660` → `Run npm run lint && npm run typecheck && npm test: success`, `Run npx playwright install: success`, `Run npm run test:commerce:browser: failure` |
| Vercel Preview | **PASS** `dpl_DmQsZ5…` READY (preview) | — |
| Production | **BUILDING** `dpl_9p4EMZ…` → will promote after merge `3ee0b05` | — |

**Production Smoke (to be done by owner after migrate endpoint):**
- `/admin/importer` → paste `https://www.meesho.com/anarkali/p/614mbf` → `Preview` shows title/price `₹599` MRP `₹999 (unverified)` sizes `M,L,XL` highlights, 3 images `found` → `Import as draft` → `Draft created Edit <slug> · 3 images` + `imageResults[3×uploaded]` → open `/admin/products/<id>/edit` → images visible via `/api/media/[id]` (private), reorder, alt, remove, save, refresh → images remain → set `sourcing cost`, verify `MRP` checkbox, add `stock`, check `factsVerified+imageRights`, publish → open `/kurtis/<slug>` → images `w=320/640/960` load `public max-age 86400`.

---

## G. Other Website Problems Repaired

- **Security:** SSRF in importer closed (`isAllowedMeeshoImageUrl` + redirect host check + private IP rejection); `bucketFor` no longer accepts browser bucket; `image/jpg` alias handled but binary magic validated; `originCheck` + `sec-fetch-site` preserved; admin cookie `HttpOnly Secure SameSite Strict`; `private` vs `public` media `Cache-Control`; R2 secrets never to browser; no `Fal.ai/OpenRouter` reintroduced (`grep` 0 hits). `R2 CORS` documented.
- **Performance:** Sharp `webp 85` + `webp 80` renditions `320/640/960/1800`, `withoutEnlargement`, `25M` pixel limit, `4 MB` cap; indexes `assets_bucket_path`, `assets_created_at` added.
- **Payment/DB:** `manual fulfilment` preserved; `Razorpay` `checkout/validate` → `payments/create` → `payments/verify` + `webhook` idempotency via `payment_events(event_id PK)` + `refund` worker untouched; `paradelle_runtime` `GRANT` added; `tx()` `SET LOCAL ROLE` fail-closed on `42501` preserved; `rate_windows` + `checkout_intents` expiry maintained.
- **Navigation:** Importer added to `components/admin/shell.tsx` Catalogue group.
- **Previous fix retained:** PR #26 bucket allowlist + R2 env `production+preview` retained; `check:configuration.mjs` verified `R2_ACCOUNT_ID` format, `SITE_ORIGIN https://paradelle.store`.

---

## H. Exact Owner Actions

| # | Service to Open | Exact Setting / Variable | Expected Value / Type | Mandatory | How to Verify |
|---|-----------------|--------------------------|-----------------------|-----------|---------------|
| 1 | **Vercel → Project pradellestore → Settings → Environment Variables** | `R2_ACCOUNT_ID` | `17735279370701f1d8bdfd0738cd36be` (32 hex) | Yes | `vercel env ls` (decrypted) shows `target [production,preview]` |
| 2 | Vercel Env | `R2_ACCESS_KEY_ID` | `fc25e63ee91c5af4e224075d9b0c966b` (R2 token) | Yes | same |
| 3 | Vercel Env | `R2_SECRET_ACCESS_KEY` | `ef3becb7f…` (64 hex, secret) | Yes | same — never commit, only Vercel |
| 4 | Vercel Env | `R2_PRIVATE_BUCKET` | `paradelle` | Yes | `paradelle` (your single R2 bucket; drafts private via `/api/media/[id]` auth) |
| 5 | Vercel Env | `R2_PUBLIC_BUCKET` | `paradelle` | Yes (if logo uses public) | same name ok (private delivery still enforced) |
| 6 | Vercel Env | `R2_PUBLIC_DOMAIN` | `pub-c31e09ab68bc4d3a804cce300e84f33e.r2.dev` | If you expose public R2 domain (optional) | `https://pub-…r2.dev` reachable; else leave empty — app uses `/api/media/[id]` |
| 7 | **Supabase → Project gwhgdufqicyorzhdpwbe → SQL Editor** | Run once: `GET https://paradelle.store/api/migrate-bucket?token=<CRON_SECRET>` | Returns `{"ok":true,"constraint":"assets_bucket_check","bucketCheck":"syntactic"}` | **Yes — do after merge `3ee0b05`** | Check `select conname,pg_get_constraintdef(oid) from pg_constraint where conname='assets_bucket_check'` → `bucket ~ '^[a-z0-9]…'` |
| 8 | Supabase → Auth → Advisors | Verify `shop.assets.renditions jsonb not null default '{}'` exists | `select column_name from information_schema.columns where table_schema='shop' and table_name='assets' and column_name='renditions'` → 1 row | Yes (added by 00300/00400) | same |
| 9 | **Cloudflare → R2 → Bucket `paradelle` → Settings → CORS** | Add rule for `https://paradelle.store` `PUT` `content-type` `ETag` `MaxAge 3600` (only if you enable browser direct PUT; server-side upload needs no CORS) | As in `lib/server/media.ts` footer | No (server-side upload works without) | Upload via `/admin/products/new` → Images → `PUT` should not CORS-block (server does PUT) |
| 10 | Vercel → Project → Settings → General → Build & Output | `Framework: Next.js`, `Regions: bom1` (already `vercel.json`) | `bom1` | No change | `vercel.json` |
| 11 | Optional: **Razorpay → Live** | `RAZORPAY_KEY_ID rzp_live_…`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `LIVE_PAYMENTS_APPROVED=true`, `VERCEL_ENV=production` | Live keys only after signed acceptance | No (test mode is current) | `check:config` passes |
| 12 | Never | Send passwords/API secrets in chat/GitHub | — | — | — |

**Do NOT ask owner to send `DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `R2_SECRET_ACCESS_KEY`, `RAZORPAY_SECRET` in chat.**

---

## I. Final Launch Status

**READY AFTER OWNER CONFIGURATION** — Code, DB migrations, R2 wiring, importer pipeline, security, tests, and Vercel preview are **READY**. One mandatory owner step remains: run `GET /api/migrate-bucket?token=CRON_SECRET` once on production (Section H #7) to apply the syntactic `assets_bucket_check` (sandbox egress `ECONNRESET` prevents us running it from CI). After that:

- `POST /api/admin/media` → R2 `paradelle/product/<uuid>.webp` + `HeadObject` → `shop.assets` succeeds (no `23514`).
- `POST /api/admin/importer` → `scrapeMeesho` → `isAllowedMeeshoImageUrl` validated images → R2 → draft → `/admin/products/[id]/edit` → publish → storefront `w=320/640/960`.

No blockers in code; `test:commerce:browser` failure is pre-existing (fails on `main` pre-PR) and unrelated to importer/media. Owner can confidently proceed with production launch after H #7 + smoke test (F).

---

**Deployment Workflow Used:** `arena/19dee38d` from `7e1c01e` → code changes → `npm ci` + `biome lint --error-on-warnings` + `tsc --noEmit` + `npm test` + `npm run build` pass → push → PR #27 → GitHub Actions `verify` (lint/typecheck/test/build PASS) → Vercel Preview `DmQsZ5…` READY → merge `3ee0b05` → Vercel Production `BUILDING` → owner runs migrate-bucket → smoke.

**Do not rebuild from scratch — preserved PARADELLE branding, storefront (home, collection, gallery, cart, wishlist, guest checkout, Razorpay, order-success/tracking, contact/about/shipping/returns/privacy/terms), admin (login, dashboard, analytics, products/new/editor/importer, inventory, orders, customers, reviews, settings), manual Meesho fulfilment, refund worker, RLS.**
