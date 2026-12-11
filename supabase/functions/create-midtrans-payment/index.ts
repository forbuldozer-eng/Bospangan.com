const allowedOrigins = new Set([
  "https://bospangan-com.pages.dev",
  "https://bospangan.com",
  "https://www.bospangan.com",
  ...(Deno.env.get("ALLOWED_ORIGINS") ?? "").split(",").map((v) => v.trim()).filter(Boolean),
]);

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  const headers: Record<string,string> = {
    "Access-Control-Allow-Headers": "apikey, authorization, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (allowedOrigins.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function getSecretKey() {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys.default) return String(keys.default);
  } catch { /* legacy fallback below */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

function getPublishableKey() {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
    if (keys.default) return String(keys.default);
  } catch { /* legacy fallback below */ }
  return Deno.env.get("SUPABASE_ANON_KEY") ?? "";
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

function basicAuth(key: string) {
  return "Basic " + btoa(key + ":");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);

  const origin = req.headers.get("origin") ?? "";
  if (!origin || !allowedOrigins.has(origin)) return json(req, { error: "Origin tidak diizinkan." }, 403);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const publishableKey = getPublishableKey();
  const secretKey = getSecretKey();
  const midtransServerKey = Deno.env.get("MIDTRANS_SERVER_KEY") ?? "";
  const isProduction = Deno.env.get("MIDTRANS_IS_PRODUCTION") === "true";

  if (!supabaseUrl || !publishableKey || !secretKey || !midtransServerKey) {
    return json(req, { error: "Konfigurasi server pembayaran belum lengkap." }, 500);
  }

  const authorization = req.headers.get("authorization") ?? "";
  const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
  if (!bearer) return json(req, { error: "Login pelanggan diperlukan." }, 401);

  try {
    // Verify the customer JWT against Supabase Auth, never trust a user ID from the body.
    const userResponse = await fetch(supabaseUrl.replace(/\/+$/, "") + "/auth/v1/user", {
      headers: { apikey: publishableKey, Authorization: "Bearer " + bearer },
    });
    if (!userResponse.ok) return json(req, { error: "Sesi login tidak valid. Silakan login kembali." }, 401);
    const user = await userResponse.json();
    if (!user?.id || !user?.email) return json(req, { error: "Akun pelanggan tidak valid." }, 401);

    const raw = await req.text();
    if (raw.length > 8000) return json(req, { error: "Permintaan terlalu besar." }, 413);
    const input = JSON.parse(raw);
    const orderId = String(input.order_id ?? "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
      return json(req, { error: "ID pesanan tidak valid." }, 400);
    }

    const orderRows = await rest(
      "orders?select=id,order_number,customer_id,customer_name,customer_email,customer_phone,transaction_type,status,payment_status,total&id=eq." + encodeURIComponent(orderId) + "&limit=1",
      secretKey,
    );
    const order = Array.isArray(orderRows) ? orderRows[0] : null;
    if (!order) return json(req, { error: "Pesanan tidak ditemukan." }, 404);
    if (order.customer_id !== user.id || String(order.customer_email).toLowerCase() !== String(user.email).toLowerCase()) {
      return json(req, { error: "Anda tidak memiliki akses pembayaran untuk pesanan ini." }, 403);
    }
    if (order.transaction_type !== "regular" || order.status !== "confirmed") {
      return json(req, { error: "Pembayaran hanya tersedia untuk pesanan reguler yang sudah dikonfirmasi Admin." }, 409);
    }
    if (order.payment_status === "paid") return json(req, { error: "Pesanan ini sudah dibayar." }, 409);
    if (!["unpaid", "pending"].includes(order.payment_status)) {
      return json(req, { error: "Status pembayaran pesanan tidak memungkinkan transaksi baru." }, 409);
    }

    const amount = Number(order.total);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return json(req, { error: "Total pesanan harus berupa nominal Rupiah bulat dan lebih dari nol." }, 409);
    }

    // Reuse a still-valid Snap session instead of generating duplicate payment intents.
    const existingRows = await rest(
      "payment_transactions?select=id,provider_reference,provider_token,payment_url,expires_at,status&provider=eq.midtrans&order_id=eq." +
      encodeURIComponent(order.id) + "&order=created_at.desc&limit=1",
      secretKey,
    );
    const existing = Array.isArray(existingRows) ? existingRows[0] : null;
    if (
      existing?.status === "pending" &&
      existing?.provider_token &&
      existing?.payment_url &&
      existing?.expires_at &&
      new Date(existing.expires_at).getTime() > Date.now() + 60_000
    ) {
      return json(req, {
        success: true,
        reused: true,
        order_number: order.order_number,
        redirect_url: existing.payment_url,
        snap_token: existing.provider_token,
        expires_at: existing.expires_at,
      });
    }

    const providerOrderId = String(order.order_number) + "-P-" + crypto.randomUUID().replaceAll("-", "").slice(0, 8);
    const baseUrl = isProduction ? "https://app.midtrans.com" : "https://app.sandbox.midtrans.com";
    const payload = {
      transaction_details: { order_id: providerOrderId, gross_amount: amount },
      customer_details: {
        first_name: String(order.customer_name ?? "Pelanggan Bos Pangan").slice(0, 50),
        email: String(order.customer_email).slice(0, 100),
        phone: String(order.customer_phone ?? "").slice(0, 20),
      },
      expiry: { unit: "hour", duration: 24 },
    };

    const midtransResponse = await fetch(baseUrl + "/snap/v1/transactions", {
      method: "POST",
      headers: {
        Authorization: basicAuth(midtransServerKey),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
    const midtransRaw = await midtransResponse.text();
    let midtransData: any = {};
    try { midtransData = midtransRaw ? JSON.parse(midtransRaw) : {}; } catch { /* handled below */ }
    if (!midtransResponse.ok || !midtransData.token || !midtransData.redirect_url) {
      console.error("Midtrans Snap create failed:", midtransResponse.status, midtransRaw.slice(0, 1200));
      return json(req, { error: "Midtrans belum dapat membuat sesi pembayaran. Silakan coba kembali atau hubungi Admin." }, 502);
    }

    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await rest("payment_transactions", secretKey, {
      method: "POST",
      prefer: "return=minimal",
      body: {
        order_id: order.id,
        provider: "midtrans",
        provider_reference: providerOrderId,
        provider_token: midtransData.token,
        payment_url: midtransData.redirect_url,
        amount,
        currency: "IDR",
        status: "pending",
        expires_at: expiresAt,
        provider_response: { token: midtransData.token, redirect_url: midtransData.redirect_url },
      },
    });

    await rest("orders?id=eq." + encodeURIComponent(order.id) + "&payment_status=eq.unpaid", secretKey, {
      method: "PATCH",
      prefer: "return=minimal",
      body: { payment_status: "pending", updated_at: new Date().toISOString() },
    });

    return json(req, {
      success: true,
      reused: false,
      order_number: order.order_number,
      redirect_url: midtransData.redirect_url,
      snap_token: midtransData.token,
      expires_at: expiresAt,
    });
  } catch (error) {
    console.error("create-midtrans-payment:", error);
    return json(req, { error: error instanceof Error ? error.message : "Pembayaran tidak dapat dibuat." }, 500);
  }
});
