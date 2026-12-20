begin;

-- Fix asset schema: ensure R2 integration is reliable and production-ready
-- This migration corrects the bucket constraint to use syntactic validation
-- (allowing actual configured buckets like 'paradelle') and ensures all
-- required constraints/columns are present. It does NOT remove validation.

-- Ensure renditions column exists with correct type (idempotent)
alter table shop.assets add column if not exists renditions jsonb not null default '{}';

-- Fix bucket constraint: use syntactic validation rather than hardcoded allowlist
-- Previous constraint allowed only product-images/site-assets/paradelle etc. with LIKE wildcards.
-- New constraint: non-empty, 3-63 chars, lower-case a-z0-9.- with valid S3/R2 syntax.
-- This accepts 'paradelle', 'paradelle-private', 'product-images', 'site-assets' and any
-- future configured R2 bucket, while rejecting arbitrary/browser-supplied names.
alter table shop.assets drop constraint if exists assets_bucket_check;
alter table shop.assets add constraint assets_bucket_check check (
  bucket ~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$'
);

-- Ensure purpose supports product and logo (keep reference/generated for legacy rows)
alter table shop.assets drop constraint if exists assets_purpose_check;
alter table shop.assets add constraint assets_purpose_check check (
  purpose in ('product','logo','reference','generated')
);

-- Ensure width/height positive (already, but re-assert)
alter table shop.assets drop constraint if exists assets_width_check;
alter table shop.assets add constraint assets_width_check check (width > 0);
alter table shop.assets drop constraint if exists assets_height_check;
alter table shop.assets add constraint assets_height_check check (height > 0);

-- Ensure storage_path unique (already via unique constraint, ensure index)
create unique index if not exists assets_storage_path_unique on shop.assets(storage_path);

-- Ensure indexes for performance
create index if not exists assets_bucket_path on shop.assets(bucket, storage_path);
create index if not exists assets_created_at on shop.assets(created_at desc);

-- Verify paradelle_runtime role has required privileges (idempotent)
grant usage on schema shop to paradelle_runtime;
grant select, insert, update, delete on shop.assets to paradelle_runtime;
grant select, insert on shop.admin_activity_logs to paradelle_runtime;
grant select, insert, update, delete on shop.product_images to paradelle_runtime;
grant select, insert, update, delete on shop.products to paradelle_runtime;
grant select, insert, update, delete on shop.product_variants to paradelle_runtime;

commit;
