-- BosPangan B2B commerce foundation
-- Additive migration: preserves existing catalog, users, orders, CMS, and affiliate data.
begin;

alter table public.products
  add column if not exists minimum_order_quantity numeric(14,3) not null default 1,
  add column if not exists order_step_quantity numeric(14,3) not null default 1,
  add column if not exists wholesale_unit text not null default 'kg',
  add column if not exists is_wholesale boolean not null default true;

alter table public.order_items
  add column if not exists unit_snapshot text not null default 'kg',
  add column if not exists minimum_quantity_snapshot numeric(14,3) not null default 1;

create table if not exists public.customer_addresses (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references auth.users(id) on delete cascade,
  label text not null default 'Alamat utama',
  recipient_name text not null,
  phone text not null,
  address_line text not null,
  village text,
  district text,
  city text not null,
  province text not null,
  postal_code text,
  delivery_notes text,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  supplier_code text not null unique,
  company_name text not null,
  contact_name text,
  phone text,
  email text,
  address text,
  bank_name text,
  bank_account_name text,
  bank_account_number text,
  commission_rate numeric(7,4) not null default 0 check (commission_rate between 0 and 100),
  status text not null default 'active' check (status in ('active','inactive','suspended')),
  notes text not null default '',
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.products
  add column if not exists supplier_id uuid references public.suppliers(id);

create table if not exists public.inventory_batches (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id),
  supplier_id uuid references public.suppliers(id),
  batch_code text not null,
  received_at timestamptz not null default now(),
  production_date date,
  expiry_date date,
  quantity_received numeric(14,3) not null check (quantity_received > 0),
  quantity_on_hand numeric(14,3) not null check (quantity_on_hand >= 0),
  quantity_reserved numeric(14,3) not null default 0 check (quantity_reserved >= 0),
  unit_cost numeric(14,2) not null default 0 check (unit_cost >= 0),
  quality_status text not null default 'pending' check (quality_status in ('pending','passed','failed','hold')),
  storage_location text,
  notes text not null default '',
  received_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(product_id, batch_code),
  check (quantity_reserved <= quantity_on_hand)
);

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id),
  batch_id uuid references public.inventory_batches(id),
  movement_type text not null check (movement_type in ('opening','receive','reserve','release','pick','adjustment','return','damage')),
  quantity numeric(14,3) not null check (quantity > 0),
  reference_type text,
  reference_id uuid,
  note text not null default '',
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.payment_transactions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  provider text not null,
  provider_reference text,
  provider_transaction_id text,
  payment_method text,
  amount numeric(14,2) not null check (amount > 0),
  currency text not null default 'IDR',
  status text not null default 'pending' check (status in ('pending','authorized','settlement','paid','capture','failed','expired','cancelled','refunded','partially_refunded')),
  payment_url text,
  expires_at timestamptz,
  paid_at timestamptz,
  provider_response jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payment_transactions_order_id_idx on public.payment_transactions(order_id);
create index if not exists payment_transactions_provider_reference_idx on public.payment_transactions(provider, provider_reference);

create table if not exists public.payment_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_id text not null,
  payload jsonb not null,
  signature_valid boolean not null default false,
  processing_status text not null default 'received' check (processing_status in ('received','processed','ignored','failed')),
  processing_error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique(provider, event_id)
);

create table if not exists public.order_status_history (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  old_status text,
  new_status text not null,
  note text not null default '',
  changed_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.picking_lists (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','in_progress','picked','qc','packed','cancelled')),
  assigned_to uuid references public.profiles(id),
  created_by uuid references public.profiles(id),
  started_at timestamptz,
  completed_at timestamptz,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.picking_list_items (
  id uuid primary key default gen_random_uuid(),
  picking_list_id uuid not null references public.picking_lists(id) on delete cascade,
  order_item_id uuid not null references public.order_items(id),
  product_id uuid not null references public.products(id),
  batch_id uuid references public.inventory_batches(id),
  quantity_required numeric(14,3) not null check (quantity_required > 0),
  quantity_picked numeric(14,3) not null default 0 check (quantity_picked >= 0),
  unit text not null,
  notes text not null default '',
  created_at timestamptz not null default now(),
  check (quantity_picked <= quantity_required)
);

create table if not exists public.quality_checks (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  order_item_id uuid references public.order_items(id),
  batch_id uuid references public.inventory_batches(id),
  checked_by uuid references public.profiles(id),
  result text not null check (result in ('passed','failed','hold')),
  checked_quantity numeric(14,3),
  notes text not null default '',
  checked_at timestamptz not null default now()
);

create table if not exists public.shipments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  shipment_number text not null unique,
  courier_name text,
  vehicle_number text,
  driver_name text,
  driver_phone text,
  tracking_number text,
  delivery_status text not null default 'preparing' check (delivery_status in ('preparing','dispatched','in_transit','delivered','failed','returned')),
  shipping_cost numeric(14,2) not null default 0 check (shipping_cost >= 0),
  estimated_delivery_at timestamptz,
  dispatched_at timestamptz,
  delivered_at timestamptz,
  proof_of_delivery_url text,
  recipient_name text,
  delivery_notes text not null default '',
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.supplier_commissions (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id),
  order_id uuid not null references public.orders(id),
  order_item_id uuid references public.order_items(id),
  commission_base numeric(14,2) not null check (commission_base >= 0),
  commission_rate numeric(7,4) not null check (commission_rate between 0 and 100),
  commission_amount numeric(14,2) not null check (commission_amount >= 0),
  status text not null default 'pending' check (status in ('pending','approved','payable','paid','void')),
  paid_at timestamptz,
  notes text not null default '',
  created_at timestamptz not null default now(),
  unique(order_item_id)
);

create index if not exists customer_addresses_customer_idx on public.customer_addresses(customer_id);
create index if not exists inventory_batches_product_idx on public.inventory_batches(product_id, expiry_date);
create index if not exists stock_movements_product_created_idx on public.stock_movements(product_id, created_at desc);
create index if not exists order_status_history_order_idx on public.order_status_history(order_id, created_at desc);
create index if not exists picking_lists_order_idx on public.picking_lists(order_id);
create index if not exists shipments_order_idx on public.shipments(order_id);

-- Quantity rules are enforced at database level; admin controls the catalog values.
alter table public.products
  drop constraint if exists products_minimum_order_quantity_check,
  add constraint products_minimum_order_quantity_check check (minimum_order_quantity > 0),
  drop constraint if exists products_order_step_quantity_check,
  add constraint products_order_step_quantity_check check (order_step_quantity > 0);

-- Enable RLS on every newly created exposed table.
alter table public.customer_addresses enable row level security;
alter table public.suppliers enable row level security;
alter table public.inventory_batches enable row level security;
alter table public.stock_movements enable row level security;
alter table public.payment_transactions enable row level security;
alter table public.payment_webhook_events enable row level security;
alter table public.order_status_history enable row level security;
alter table public.picking_lists enable row level security;
alter table public.picking_list_items enable row level security;
alter table public.quality_checks enable row level security;
alter table public.shipments enable row level security;
alter table public.supplier_commissions enable row level security;

-- Remove/recreate named policies to keep this migration re-runnable.
drop policy if exists "customers manage own addresses" on public.customer_addresses;
create policy "customers manage own addresses" on public.customer_addresses
  for all to authenticated
  using ((select auth.uid()) = customer_id or public.is_admin())
  with check ((select auth.uid()) = customer_id or public.is_admin());

drop policy if exists "admins manage suppliers" on public.suppliers;
create policy "admins manage suppliers" on public.suppliers
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admins manage inventory batches" on public.inventory_batches;
create policy "admins manage inventory batches" on public.inventory_batches
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admins manage stock movements" on public.stock_movements;
create policy "admins manage stock movements" on public.stock_movements
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admins manage payment transactions" on public.payment_transactions;
create policy "admins manage payment transactions" on public.payment_transactions
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "customers read own payment transactions" on public.payment_transactions;
create policy "customers read own payment transactions" on public.payment_transactions
  for select to authenticated
  using (exists (select 1 from public.orders o where o.id = payment_transactions.order_id and o.customer_id = (select auth.uid())));

drop policy if exists "admins manage order status history" on public.order_status_history;
create policy "admins manage order status history" on public.order_status_history
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "customers read own order status history" on public.order_status_history;
create policy "customers read own order status history" on public.order_status_history
  for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_status_history.order_id and o.customer_id = (select auth.uid())));

drop policy if exists "admins manage picking lists" on public.picking_lists;
create policy "admins manage picking lists" on public.picking_lists
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admins manage picking list items" on public.picking_list_items;
create policy "admins manage picking list items" on public.picking_list_items
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admins manage quality checks" on public.quality_checks;
create policy "admins manage quality checks" on public.quality_checks
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admins manage shipments" on public.shipments;
create policy "admins manage shipments" on public.shipments
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "customers read own shipments" on public.shipments;
create policy "customers read own shipments" on public.shipments
  for select to authenticated
  using (exists (select 1 from public.orders o where o.id = shipments.order_id and o.customer_id = (select auth.uid())));

drop policy if exists "admins manage supplier commissions" on public.supplier_commissions;
create policy "admins manage supplier commissions" on public.supplier_commissions
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Webhook payloads are private: only server-side service role can access them.
revoke all on public.payment_webhook_events from anon, authenticated;
grant all on public.payment_webhook_events to service_role;

-- Grant API access to authenticated clients; RLS limits each row and operation.
grant select, insert, update, delete on public.customer_addresses to authenticated;
grant select, insert, update, delete on public.suppliers to authenticated;
grant select, insert, update, delete on public.inventory_batches to authenticated;
grant select, insert, update, delete on public.stock_movements to authenticated;
grant select, insert, update, delete on public.payment_transactions to authenticated;
grant select, insert, update, delete on public.order_status_history to authenticated;
grant select, insert, update, delete on public.picking_lists to authenticated;
grant select, insert, update, delete on public.picking_list_items to authenticated;
grant select, insert, update, delete on public.quality_checks to authenticated;
grant select, insert, update, delete on public.shipments to authenticated;
grant select, insert, update, delete on public.supplier_commissions to authenticated;
grant select, insert, update, delete on public.customer_addresses to service_role;
grant select, insert, update, delete on public.suppliers to service_role;
grant select, insert, update, delete on public.inventory_batches to service_role;
grant select, insert, update, delete on public.stock_movements to service_role;
grant select, insert, update, delete on public.payment_transactions to service_role;
grant select, insert, update, delete on public.order_status_history to service_role;
grant select, insert, update, delete on public.picking_lists to service_role;
grant select, insert, update, delete on public.picking_list_items to service_role;
grant select, insert, update, delete on public.quality_checks to service_role;
grant select, insert, update, delete on public.shipments to service_role;
grant select, insert, update, delete on public.supplier_commissions to service_role;

commit;
