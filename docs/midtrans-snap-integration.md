# Midtrans Snap integration

## Architecture
- Customer must sign in. The create-payment function verifies the Supabase access token and confirms the order belongs to that customer.
- Only Admin-confirmed regular orders are eligible for payment. Special/quoted orders must first be finalized by Admin.
- The server reads the order total from the database. The browser cannot submit or override the amount.
- Supabase Edge Function `create-midtrans-payment` creates a Snap transaction and returns its hosted redirect URL.
- Supabase Edge Function `midtrans-webhook` verifies the Midtrans notification signature using the separate Signature Secret Key, then calls Midtrans GET Status API before updating any payment.
- The database RPC updates payment and order payment status atomically. The webhook log is private and idempotent.

## Secrets
Configure these as Supabase Edge Function secrets. Do not place Server Key or Signature Secret Key in Cloudflare Pages environment variables or browser JavaScript.

| Name | Purpose |
|---|---|
| `MIDTRANS_SERVER_KEY` | Server-to-server Snap and GET Status authorization |
| `MIDTRANS_SIGNATURE_KEY` | Verify `signature_key` in notifications |
| `MIDTRANS_IS_PRODUCTION` | `false` for sandbox; `true` for production |
| `MIDTRANS_PREVIOUS_SIGNATURE_KEY` | Optional temporary overlap during key rotation |
| `ALLOWED_ORIGINS` | Comma-separated storefront origins |

Supabase hosted Edge Functions provide `SUPABASE_URL`, `SUPABASE_SECRET_KEYS`, and `SUPABASE_PUBLISHABLE_KEYS`. The code also supports legacy `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_ANON_KEY` fallbacks.

### Set secrets
Use Supabase Dashboard > Edge Functions > Secrets, or the Supabase CLI:
```sh
supabase secrets set MIDTRANS_IS_PRODUCTION=false
supabase secrets set MIDTRANS_SERVER_KEY='SB-Mid-server-...'
supabase secrets set MIDTRANS_SIGNATURE_KEY='...'
supabase secrets set ALLOWED_ORIGINS='https://bospangan-com.pages.dev,https://bospangan.com,https://www.bospangan.com'
```

Local development:
1. Copy `supabase/functions/.env.example` to `supabase/functions/.env`.
2. Fill only sandbox credentials.
3. Keep `supabase/functions/.env` out of Git.

## Midtrans Dashboard
1. Start with Sandbox credentials.
2. In Midtrans MAP, set Payment Notification URL to `https://flyndyrplyvalnhzhvzw.supabase.co/functions/v1/midtrans-webhook`.
3. Configure Finish, Unfinish, and Error redirect URLs to the BosPangan customer order page.
4. Enable only the payment channels approved for the merchant.
5. Use production credentials and switch `MIDTRANS_IS_PRODUCTION=true` only after sandbox testing and merchant activation.

## Endpoints
- `POST /functions/v1/create-midtrans-payment` — requires a signed-in customer JWT; accepts `{ "order_id": "<uuid>" }`.
- `POST /functions/v1/midtrans-webhook` — public endpoint for Midtrans; `verify_jwt=false` because authenticity is checked with Midtrans signature and GET Status.

The customer can pay only after Admin sets the regular order status to `confirmed`. The order must be linked to the signed-in customer.

## Status mapping
- `settlement` -> order payment `paid`
- `capture` with `fraud_status=accept` -> `paid`
- `pending` -> `pending`
- `expire`, `cancel`, `deny` -> `unpaid` (allows a new attempt)
- `refund`, `partial_refund` -> `refunded`

The fulfilment order status is not automatically advanced by payment. Admin retains control over warehouse processing and delivery.

## Go-live checklist
- Apply all migrations in order.
- Set sandbox secrets in Supabase.
- Deploy both Edge Functions with the JWT settings above.
- Configure the webhook URL in Midtrans Sandbox.
- Test successful payment, pending payment, expiry, cancellation, invalid signature, mismatched amount, duplicate notification, and customer ownership checks.
- Verify payment and order rows in Supabase.
- Only then switch to production credentials.
