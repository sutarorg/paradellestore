begin;
-- SEO auto-sync: meta title = product name, meta description = product description
-- Google Shopping requires sku, condition, availability via view; sitemap needs updated_at
-- Backfill existing rows so published products have seo_title = title and seo_description = description
update shop.products set seo_title = title, seo_description = description where seo_title is distinct from title or seo_description is distinct from description;

-- Recreate published_catalogue with auto-synced SEO and extra fields for feed/sitemap
drop view if exists shop.published_catalogue;
create view shop.published_catalogue with(security_invoker=true) as
 select p.id,p.slug,p.category,p.title,p.description,p.selling_price,p.published_at,p.is_featured,p.is_bestseller,p.fabric,p.colour,p.occasion,
 jsonb_build_object(
   'id',p.id,
   'sku',coalesce(p.sku,''),
   'slug',p.slug,
   'name',p.title,
   'published',true,
   'publishedAt',p.published_at,
   'updatedAt',p.updated_at,
   'pricePaise',p.selling_price,
   'mrpPaise',p.compare_at_price,
   'description',p.description,
   'categories',jsonb_build_array(p.category),
   'fabric',p.fabric,
   'style',initcap(p.category),
   'colour',p.colour,
   'occasion',case when p.occasion='' then '[]'::jsonb else jsonb_build_array(p.occasion) end,
   'seoTitle',p.title,
   'seoDescription',p.description,
   'newArrival',p.published_at>now()-interval '30 days',
   'bestseller',p.is_bestseller,
   'taxNote',case when p.details#>>'{costs,tax}'='inclusive' then 'Price includes applicable GST.' end,
   'specifications',jsonb_strip_nulls(jsonb_build_object('Pattern',nullif(p.pattern,''),'Sleeves',nullif(p.sleeve_type,''),'Neckline',nullif(p.neck_style,''),'Length',nullif(p.kurti_length,''),'Care',nullif(p.care_instructions,''),'Measurements',nullif(p.details#>>'{attrs,measurements}',''),'Details',nullif(p.details#>>'{attrs,specifications}',''))),
   'images',(select jsonb_agg(jsonb_build_object('src','/api/media/'||i.asset_id,'alt',i.alt_text) order by i.image_order) from shop.product_images i where i.product_id=p.id),
   'variants',(select jsonb_agg(jsonb_build_object('id',v.id,'size',v.size,'colour',nullif(v.colour,''),'sku',coalesce(v.sku,''),'pricePaise',v.variant_price_override,'stock',case when v.is_available then greatest(0,v.stock_quantity-coalesce((select sum(r.quantity) from shop.reservations r where r.variant_id=v.id and r.expires_at>now()),0)) else 0 end) order by v.created_at,v.id) from shop.product_variants v where v.product_id=p.id),
   'reviews',coalesce((select jsonb_agg(x.row) from(select jsonb_build_object('id',r.id,'displayName','PARADELLE customer','body',r.review_text,'rating',r.rating,'verified',true) row from shop.product_reviews r where r.product_id=p.id and r.publication_status='published' and r.verification_status='purchase' order by r.created_at desc limit 20)x),'[]'),
   'sourceReviews',coalesce((select jsonb_agg(x.row) from(select jsonb_build_object('id',r.id,'body',r.review_text,'rating',r.rating,'source',r.source,'permission','granted','approved',true) row from shop.product_reviews r where r.product_id=p.id and r.publication_status='published' and r.verification_status='licensed' order by r.created_at desc limit 10)x),'[]')
 ) product
 from shop.products p where p.status='published';

grant select on shop.published_catalogue to paradelle_runtime;

-- Ensure cron for orphan media cleanup can run (no new table, just function permissions already granted)
commit;
