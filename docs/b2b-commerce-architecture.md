# BosPangan B2B Commerce Architecture

## Product decisions
- Business model: B2B wholesale for warung and UMKM.
- Inventory ownership: centrally managed by BosPangan Admin.
- Payment: hosted payment gateway integration; provider is intentionally configurable until the business selects a provider.
- Existing public catalog, authentication, CMS, products, orders, affiliate, and invoice data must be preserved.
- Deployment target: Cloudflare Pages. Backend: existing Supabase project.

## Existing foundation
The Supabase project already contains `profiles`, `products`, `orders`, `order_items`, `product_categories`, `affiliates`, and `invoice_records`. Existing order and product records are reused. The migration is additive.

## New database domains
- Customer delivery addresses: `customer_addresses`.
- Supplier master data: `suppliers`.
- Batch-based stock: `inventory_batches`, `stock_movements`.
- Payment records: `payment_transactions`, `payment_webhook_events`.
- Operational order traceability: `order_status_history`.
- Warehouse fulfilment: `picking_lists`, `picking_list_items`, `quality_checks`.
- Delivery: `shipments`.
- Supplier settlement: `supplier_commissions`.

## Order lifecycle
1. Customer signs in and builds a cart.
2. Checkout creates an order using current catalog prices and MOQ/step rules.
3. Admin verifies stock, batch quality, final price, delivery fee, and schedule.
4. Server creates a payment transaction with the chosen gateway.
5. A verified gateway webhook updates payment status. Browser redirects are never trusted as proof of payment.
6. Admin warehouse creates picking list, reserves/picks batch quantities, performs QC, and packs.
7. Admin records shipment and proof of delivery.
8. Customer confirms receipt; Admin closes the order.
9. Supplier commission is calculated from the fulfilled order items and settled by Admin.

## Security rules
- All new public-schema tables have RLS enabled.
- Admin-only operations use the existing `public.is_admin()` helper and existing `profiles.role` authorization.
- Customers can read only their own addresses, payment records, shipments, and order-status history.
- Payment webhook payloads are not accessible to browser roles; only server-side service-role code can process them.
- Gateway secrets and Supabase service-role credentials must never be placed in frontend code or public environment variables.
- Payment settlement must be idempotent and verified server-side before changing an order to paid.

## Gateway integration contract
Provider adapter should expose:
- `createPayment(order, customer)`: create a hosted checkout/payment intent and persist provider reference, URL, amount, and expiry.
- `verifyWebhook(request)`: verify provider signature using server-side secret.
- `normalizeStatus(payload)`: map provider event to the internal payment status enum.
- `refund(payment, amount)`: optional later phase.

The provider must be selected before wiring live API calls and webhook signature validation.
