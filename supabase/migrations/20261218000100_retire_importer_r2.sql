begin;
-- Retire importer feature: remove Fal/OpenRouter worker branches, keep refund worker only
-- Drop job_register view that exposed product_import_jobs
drop view if exists shop.job_register;

-- Relax assets bucket constraint to allow R2 buckets (private/public)
alter table shop.assets drop constraint if exists assets_bucket_check;
alter table shop.assets add constraint assets_bucket_check check (
  bucket in ('product-images','site-assets','paradelle-private','paradelle-public')
  or bucket like 'paradelle-%'
  or bucket like '%r2%'
);

-- Restrict work_queue to refund operations only
alter table shop.work_queue drop constraint if exists work_queue_kind_check;
alter table shop.work_queue add constraint work_queue_kind_check check (kind in ('refund','refund-check'));

-- Ensure assets purpose no longer requires generated/reference for new inserts,
-- but keep legacy values allowed for existing rows
alter table shop.assets drop constraint if exists assets_purpose_check;
alter table shop.assets add constraint assets_purpose_check check (purpose in ('product','logo','reference','generated'));

-- Product images may have legacy generation columns; keep table but ensure index exists
drop index if exists shop.product_image_asset;
create index if not exists product_images_asset_id on shop.product_images(asset_id);

-- Add R2 verification columns for migration (dry-run checksums)
alter table shop.assets add column if not exists checksum text;
alter table shop.assets add column if not exists r2_etag text;
alter table shop.assets add column if not exists migrated_at timestamptz;

-- Add indexes for analytics/report performance (Asia/Kolkata queries)
create index if not exists assets_created_at on shop.assets(created_at desc);
create index if not exists assets_bucket_path on shop.assets(bucket, storage_path);
create index if not exists products_status_published_at on shop.products(status, published_at desc) where status='published';
create index if not exists orders_created_at_desc on shop.orders(created_at desc);

-- Remove unused licensed_sources constraints that referenced imports (keep table for audit but no FK)
-- product_import_jobs retained for audit; ensure updated_at index exists
create index if not exists import_recent on shop.product_import_jobs(updated_at desc);

commit;
