-- Add optional reference pricing for product promotions.
-- The current products.price remains the amount used in orders and checkout.
begin;

alter table public.products
  add column if not exists compare_at_price numeric(14,2);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.products'::regclass
      and conname = 'products_compare_at_price_gt_price_check'
  ) then
    alter table public.products
      add constraint products_compare_at_price_gt_price_check
      check (compare_at_price is null or compare_at_price > price);
  end if;
end
$$;

comment on column public.products.compare_at_price is
  'Optional original/reference price shown crossed out when it exceeds the current sale price.';

commit;
