-- Align newly added B2B unit snapshots with the existing catalog's configured unit.
update public.products
set wholesale_unit = unit
where wholesale_unit = 'kg' and coalesce(unit, '') <> '';

update public.order_items oi
set unit_snapshot = p.unit
from public.products p
where oi.product_id = p.id
  and (oi.unit_snapshot = 'kg' or oi.unit_snapshot is null)
  and coalesce(p.unit, '') <> '';
