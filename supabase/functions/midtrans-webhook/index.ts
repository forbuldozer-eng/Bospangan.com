const encoder = new TextEncoder();

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function getSecretKey() {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys.default) return String(keys.default);
  } catch { /* legacy fallback below */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

function hex(bytes: Uint8Array) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function digest(algorithm: string, value: string) {
  return hex(new Uint8Array(await crypto.subtle.digest(algorithm, encoder.encode(value))));
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

function basicAuth(key: string) {
  return "Basic " + btoa(key + ":");
}

async function rest(path: string, key: string, options: { method?: string; body?: unknown; prefer?: string } = {}) {
  const url = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
  const headers: Record<string,string> = { apikey: key, "Content-Type": "application/json" };
  if (options.prefer) headers.Prefer = options.prefer;
  const response = await fetch(url + "/rest/v1/" + path, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const raw = await response.text();
  let data: any = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) throw new Error("Supabase request failed (" + response.status + "): " + (data?.message ?? data?.details ?? raw));
  return data;
}

async function verifySignature(body: any, signatureSecret: string, previousSecret: string) {
  const orderId = String(body.order_id ?? "");
  const statusCode = String(body.status_code ?? "");
  const grossAmount = String(body.gross_amount ?? "");
  const received = String(body.signature_key ?? "").toLowerCase();
  if (!orderId || !statusCode || !grossAmount || !/^[a-f0-9]{128}$/.test(received)) return false;
  const candidates = [signatureSecret, previousSecret].filter(Boolean);
  for (const secret of candidates) {
    const expected = await digest("SHA-512", orderId + statusCode + grossAmount + secret);
    if (safeEqual(expected, received)) return true;
  }
  return false;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const secretKey = getSecretKey();
  const serverKey = Deno.env.get("MIDTRANS_SERVER_KEY") ?? "";
  const signatureSecret = Deno.env.get("MIDTRANS_SIGNATURE_KEY") ?? "";
  const previousSignatureSecret = Deno.env.get("MIDTRANS_PREVIOUS_SIGNATURE_KEY") ?? "";
  const isProduction = Deno.env.get("MIDTRANS_IS_PRODUCTION") === "true";
  if (!supabaseUrl || !secretKey || !serverKey || !signatureSecret) {
    console.error("Midtrans webhook secrets are not fully configured.");
    return json({ error: "Webhook configuration incomplete" }, 500);
  }

  try {
    const raw = await req.text();
    if (raw.length > 64_000) return json({ error: "Payload too large" }, 413);
    const body = JSON.parse(raw);
    if (!(await verifySignature(body, signatureSecret, previousSignatureSecret))) {
      console.warn("Rejected Midtrans webhook: invalid signature.");
      return json({ error: "Invalid signature" }, 401);
    }

    const providerOrderId = String(body.order_id ?? "");
    const statusUrl = (isProduction ? "https://api.midtrans.com" : "https://api.sandbox.midtrans.com") +
      "/v2/" + encodeURIComponent(providerOrderId) + "/status";
    const statusResponse = await fetch(statusUrl, {
      headers: { Authorization: basicAuth(serverKey), Accept: "application/json" },
    });
    const statusRaw = await statusResponse.text();
    let verified: any = {};
    try { verified = statusRaw ? JSON.parse(statusRaw) : {}; } catch { /* retry below */ }
    if (!statusResponse.ok || String(verified.order_id ?? "") !== providerOrderId) {
      console.error("Midtrans GET Status verification failed:", statusResponse.status, statusRaw.slice(0, 1000));
      return json({ error: "Unable to verify transaction status with Midtrans" }, 502);
    }

    const gross = Number(verified.gross_amount);
    const notifiedGross = Number(body.gross_amount);
    if (!Number.isFinite(gross) || !Number.isFinite(notifiedGross) || Math.round(gross * 100) !== Math.round(notifiedGross * 100)) {
      return json({ error: "Payment amount mismatch" }, 400);
    }

    const status = String(verified.transaction_status ?? "");
    const fraudStatus = String(verified.fraud_status ?? "");
    if (status === "capture" && fraudStatus !== "accept") {
      // A capture under review/denied is not considered paid.
      verified.transaction_status = fraudStatus === "deny" ? "deny" : "pending";
    }

    const allowed = new Set(["pending","settlement","capture","expire","cancel","deny","refund","partial_refund","authorize"]);
    if (!allowed.has(String(verified.transaction_status))) {
      return json({ error: "Unsupported Midtrans transaction status" }, 400);
    }

    const rpcResult = await rest("rpc/apply_midtrans_payment_update", secretKey, {
      method: "POST",
      body: {
        p_order_number: providerOrderId,
        p_status: String(verified.transaction_status),
        p_provider_transaction_id: String(verified.transaction_id ?? ""),
        p_gross_amount: Number(verified.gross_amount),
        p_provider_response: {
          order_id: verified.order_id,
          transaction_id: verified.transaction_id,
          transaction_status: verified.transaction_status,
          fraud_status: verified.fraud_status ?? null,
          payment_type: verified.payment_type ?? null,
          status_code: verified.status_code ?? null,
          gross_amount: verified.gross_amount,
          transaction_time: verified.transaction_time ?? null,
          settlement_time: verified.settlement_time ?? null,
        },
      },
    });

    const eventId = await digest(
      "SHA-256",
      [verified.transaction_id ?? providerOrderId, verified.status_code ?? "", verified.transaction_status ?? "", verified.gross_amount ?? ""].join("|"),
    );
    await rest("payment_webhook_events?on_conflict=provider,event_id", secretKey, {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=minimal",
      body: {
        provider: "midtrans",
        event_id: eventId,
        payload: body,
        signature_valid: true,
        processing_status: "processed",
        processed_at: new Date().toISOString(),
      },
    });

    return json({ success: true, result: rpcResult ?? null });
  } catch (error) {
    console.error("midtrans-webhook:", error);
    // Non-2xx tells Midtrans to retry transient failures.
    return json({ error: "Webhook could not be processed" }, 500);
  }
});
