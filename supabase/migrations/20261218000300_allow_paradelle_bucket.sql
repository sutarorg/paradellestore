begin;
-- Allow bucket named exactly "paradelle" (user's current R2_PRIVATE_BUCKET/R2_PUBLIC_BUCKET)
alter table shop.assets drop constraint if exists assets_bucket_check;
alter table shop.assets add constraint assets_bucket_check check (
  bucket in ('product-images','site-assets','paradelle','paradelle-private','paradelle-public')
  or bucket like 'paradelle-%'
  or bucket like '%paradelle%'
  or bucket like '%r2%'
);
commit;
