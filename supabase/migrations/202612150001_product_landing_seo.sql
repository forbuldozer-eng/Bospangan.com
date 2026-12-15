-- Product landing-page SEO metadata for Bos Pangan.
-- Safe to run more than once in the configured Supabase project.
begin;

alter table public.products
  add column if not exists seo_title text not null default '',
  add column if not exists seo_description text not null default '';

create index if not exists products_published_slug_idx
  on public.products (slug)
  where is_published = true;

comment on column public.products.seo_title is 'Optional SEO title for the public product detail page.';
comment on column public.products.seo_description is 'Optional meta description for the public product detail page.';

commit;
