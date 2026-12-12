-- Add future publication times to the Bos Pangan article CMS.
-- Scheduled rows remain private until their publication time.
begin;

alter table public.cms_articles
  drop constraint if exists cms_articles_status_check;

alter table public.cms_articles
  add constraint cms_articles_status_check
  check (status = any (array['draft'::text, 'published'::text, 'scheduled'::text]));

drop policy if exists "public reads published CMS articles" on public.cms_articles;
create policy "public reads published CMS articles"
  on public.cms_articles
  for select
  to anon
  using (
    status = 'published'
    and (published_at is null or published_at <= now())
  );

drop policy if exists "public reads due scheduled CMS articles" on public.cms_articles;
create policy "public reads due scheduled CMS articles"
  on public.cms_articles
  for select
  to anon, authenticated
  using (
    status = 'scheduled'
    and published_at is not null
    and published_at <= now()
  );

drop policy if exists "users read published or admins all CMS articles" on public.cms_articles;
create policy "users read published or admins all CMS articles"
  on public.cms_articles
  for select
  to authenticated
  using (
    (
      status = 'published'
      and (published_at is null or published_at <= now())
    )
    or (
      status = 'scheduled'
      and published_at is not null
      and published_at <= now()
    )
    or is_admin()
  );

create index if not exists cms_articles_scheduled_at_idx
  on public.cms_articles (published_at)
  where status = 'scheduled';

commit;
