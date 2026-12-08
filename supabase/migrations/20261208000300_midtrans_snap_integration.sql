-- Midtrans Snap integration hardening.
-- Additive and safe to apply after 20261208000100_b2b_commerce_foundation.sql.
begin;

alter table public.payment_transactions
  add column if not exists provider_token text;

create unique index if not exists payment_transactions_provider_reference_uidx
  on public.payment_transactions(provider, provider_reference)
  where provider_reference is not null;

create index if not exists payment_transactions_order_created_idx
  on public.payment_transactions(order_id, created_at desc);

-- Atomically update the payment row and corresponding order after a webhook
-- has been verified against Midtrans' Signature Secret Key and GET Status API.
create or replace function public.apply_midtrans_payment_update(
  p_order_number text,
  p_status text,
  p_provider_transaction_id text,
  p_provider_response jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order_id uuid;
  v_payment_id uuid;
  v_order_payment_status text;
begin
  if p_status not in (
    'pending','settlement','capture','expire','cancel','deny',
    'refund','partial_refund','authorize'
  ) then
    raise exception 'Unsupported Midtrans status';
  end if;

  update public.payment_transactions
  set status = case p_status
        when 'expire' then 'expired'
        when 'cancel' then 'cancelled'
        when 'deny' then 'failed'
        when 'refund' then 'refunded'
        when 'partial_refund' then 'partially_refunded'
        else p_status
      end,
      provider_transaction_id = coalesce(nullif(p_provider_transaction_id, ''), provider_transaction_id),
      provider_response = coalesce(p_provider_response, '{}'::jsonb),
      paid_at = case
        when p_status in ('settlement','capture') then coalesce(paid_at, now())
        else paid_at
      end,
      updated_at = now()
  where provider = 'midtrans'
    and provider_reference = p_order_number
  returning id, order_id into v_payment_id, v_order_id;

  if v_payment_id is null then
    raise exception 'Midtrans payment reference not found';
  end if;

  v_order_payment_status := case
    when p_status in ('settlement','capture') then 'paid'
    when p_status in ('refund','partial_refund') then 'refunded'
    when p_status = 'pending' then 'pending'
    else 'unpaid'
  end;

  update public.orders
  set payment_status = v_order_payment_status,
      updated_at = now()
  where id = v_order_id;

  return jsonb_build_object(
    'success', true,
    'payment_id', v_payment_id,
    'order_id', v_order_id,
    'payment_status', v_order_payment_status
  );
end;
$$;

revoke all on function public.apply_midtrans_payment_update(text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.apply_midtrans_payment_update(text,text,text,jsonb) to service_role;

commit;
