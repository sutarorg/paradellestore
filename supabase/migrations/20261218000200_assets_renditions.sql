begin;
-- Ensure assets.renditions exists for R2 image pipeline (product 320/640/960 variants)
alter table shop.assets add column if not exists renditions jsonb not null default '{}';
commit;
