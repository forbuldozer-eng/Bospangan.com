import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "/auth-config.js";

const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (selector) => document.querySelector(selector);
const money = (value) => "Rp" + Number(value || 0).toLocaleString("id-ID");
const text = (value) => String(value ?? "");
const params = new URLSearchParams(location.search);
const slug = (params.get("slug") || location.pathname.split("/").filter(Boolean).pop() || "").trim();
const whatsappNumber = "6289696211179";

function setMeta(selector, attribute, value, createName, createValue) {
  let node = document.head.querySelector(selector);
  if (!node) {
    node = document.createElement("meta");
    node.setAttribute(createName, createValue);
    document.head.append(node);
  }
  node.setAttribute(attribute, value || "");
}
function setLink(rel, href) {
  let node = document.head.querySelector('link[rel="' + rel + '"]');
  if (!node) { node = document.createElement("link"); node.rel = rel; document.head.append(node); }
  node.href = href;
}
function fail(message) {
  document.title = "Produk tidak ditemukan | Bos Pangan";
  $("[data-product-message]").textContent = message;
  $("[data-product-message]").classList.remove("hidden");
}
function renderGallery(urls, name) {
  const valid = (Array.isArray(urls) ? urls : []).filter(url => {
    try { const parsed = new URL(url); return parsed.protocol === "https:"; } catch { return false; }
  }).slice(0, 5);
  const main = $("[data-main-image]");
  const thumbs = $("[data-thumbs]");
  if (!valid.length) {
    main.hidden = true;
    thumbs.hidden = true;
    return;
  }
  main.src = valid[0];
  main.alt = name;
  valid.forEach((url, index) => {
    const thumb = document.createElement("img");
    thumb.className = "thumb";
    thumb.src = url;
    thumb.alt = name + " - foto " + (index + 1);
    thumb.loading = "lazy";
    thumb.setAttribute("aria-current", index === 0 ? "true" : "false");
    thumb.addEventListener("click", () => {
      main.src = url;
      thumbs.querySelectorAll(".thumb").forEach((item, i) => item.setAttribute("aria-current", i === index ? "true" : "false"));
    });
    thumbs.append(thumb);
  });
}
function youtubeEmbed(url) {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    let id = "";
    if (parsed.hostname === "youtu.be") id = parsed.pathname.slice(1);
    else if (["youtube.com","www.youtube.com","m.youtube.com"].includes(parsed.hostname)) {
      id = parsed.pathname === "/watch" ? parsed.searchParams.get("v") : parsed.pathname.split("/").filter(Boolean).pop();
    }
    return /^[A-Za-z0-9_-]{11}$/.test(id || "") ? "https://www.youtube-nocookie.com/embed/" + id : "";
  } catch { return ""; }
}
function renderRelated(items) {
  const root = $("[data-related]");
  if (!items?.length) return;
  items.forEach(product => {
    const link = document.createElement("a");
    link.href = "/produk/" + encodeURIComponent(product.slug);
    const image = document.createElement("img");
    image.loading = "lazy";
    image.alt = product.name;
    image.src = Array.isArray(product.image_urls) ? (product.image_urls[0] || "") : "";
    const name = document.createElement("strong");
    name.textContent = product.name;
    const price = document.createElement("small");
    price.textContent = money(product.price) + " / " + product.unit;
    link.append(image, name, price);
    root.append(link);
  });
  $("[data-related-section]").classList.remove("hidden");
}
async function render() {
  if (!slug) return fail("Produk yang Anda cari tidak tersedia.");
  const { data: product, error } = await db.from("products")
    .select("id,name,slug,sku,category,description,price,compare_at_price,stock,unit,minimum_order_quantity,order_step_quantity,image_urls,youtube_url,seo_title,seo_description,is_published")
    .eq("slug", slug).eq("is_published", true).maybeSingle();
  if (error || !product) return fail("Produk tidak ditemukan atau belum dipublikasikan.");
  const title = product.seo_title || (product.name + " | Bos Pangan");
  const description = product.seo_description || product.description || (product.name + " tersedia di Bos Pangan.");
  const canonical = "https://bospangan.com/produk/" + encodeURIComponent(product.slug);
  const image = Array.isArray(product.image_urls) ? product.image_urls[0] : "";
  document.title = title;
  setMeta('meta[name="description"]', "content", description.slice(0, 170), "name", "description");
  setMeta('meta[property="og:type"]', "content", "product", "property", "og:type");
  setMeta('meta[property="og:title"]', "content", title, "property", "og:title");
  setMeta('meta[property="og:description"]', "content", description, "property", "og:description");
  setMeta('meta[property="og:url"]', "content", canonical, "property", "og:url");
  if (image) setMeta('meta[property="og:image"]', "content", image, "property", "og:image");
  setMeta('meta[name="twitter:card"]', "content", "summary_large_image", "name", "twitter:card");
  setLink("canonical", canonical);

  $("[data-breadcrumb]").textContent = product.name;
  $("[data-category]").textContent = product.category || "Produk Bos Pangan";
  $("[data-name]").textContent = product.name;
  $("[data-sku]").textContent = "SKU: " + product.sku;
  $("[data-price]").textContent = money(product.price) + " / " + product.unit;
  if (Number(product.compare_at_price) > Number(product.price)) {
    $("[data-compare]").textContent = "Harga normal " + money(product.compare_at_price);
    $("[data-compare]").classList.remove("hidden");
  }
  $("[data-stock]").textContent = Number(product.stock) > 0
    ? "Stok tersedia: " + Number(product.stock).toLocaleString("id-ID") + " " + product.unit
    : "Stok sedang tidak tersedia. Hubungi admin untuk informasi.";
  $("[data-unit]").textContent = product.unit;
  $("[data-description]").textContent = product.description || "Hubungi tim Bos Pangan untuk informasi detail produk.";
  renderGallery(product.image_urls, product.name);

  const qty = $("#quantity");
  const minimumQuantity = Math.max(Number(product.minimum_order_quantity) || 1, 0.001);
  const orderStep = Math.max(Number(product.order_step_quantity) || 1, 0.001);
  qty.min = String(minimumQuantity);
  qty.step = String(orderStep);
  qty.value = String(minimumQuantity);
  qty.max = String(Math.max(Number(product.stock), minimumQuantity));
  const cartStatus = $("[data-cart-status]");
  $("[data-add-cart]").addEventListener("click", () => {
    const quantity = Number(qty.value);
    if (!Number.isFinite(quantity) || quantity < minimumQuantity || quantity > Number(product.stock)) {
      cartStatus.textContent = "Jumlah harus minimal " + minimumQuantity + " " + product.unit + " dan tidak melebihi stok.";
      return;
    }
    const steps = (quantity - minimumQuantity) / orderStep;
    if (Math.abs(steps - Math.round(steps)) > 0.000001) {
      cartStatus.textContent = "Jumlah harus mengikuti kelipatan " + orderStep + " " + product.unit + ".";
      return;
    }
    let cart = {};
    try { cart = JSON.parse(localStorage.getItem("bp-checkout-cart-v1") || "{}") || {}; } catch { cart = {}; }
    const nextQuantity = Number(cart[product.id] || 0) + quantity;
    if (nextQuantity > Number(product.stock)) {
      cartStatus.textContent = "Jumlah di keranjang melebihi stok tersedia.";
      return;
    }
    cart[product.id] = nextQuantity;
    try {
      localStorage.setItem("bp-checkout-cart-v1", JSON.stringify(cart));
      cartStatus.textContent = product.name + " berhasil ditambahkan. Lanjutkan checkout melalui katalog.";
    } catch {
      cartStatus.textContent = "Browser tidak mengizinkan penyimpanan keranjang. Silakan pesan melalui WhatsApp.";
    }
  });
  const wa = $("[data-whatsapp]");
  const updateWhatsApp = () => {
    const quantity = Math.max(0.001, Number(qty.value) || 1);
    const message = ["Halo Admin Bos Pangan, saya ingin memesan produk berikut:",
      "Produk: " + product.name, "SKU: " + product.sku,
      "Jumlah: " + quantity + " " + product.unit,
      "Harga katalog: " + money(product.price) + " / " + product.unit,
      "Link: " + canonical].join("\n");
    wa.href = "https://wa.me/" + whatsappNumber + "?text=" + encodeURIComponent(message);
  };
  qty.addEventListener("input", updateWhatsApp);
  updateWhatsApp();
  if (Number(product.stock) <= 0) wa.setAttribute("aria-disabled", "true");

  const embed = youtubeEmbed(product.youtube_url);
  if (embed) {
    const frame = document.createElement("iframe");
    frame.className = "video";
    frame.src = embed;
    frame.title = "Video produk " + product.name;
    frame.loading = "lazy";
    frame.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    frame.allowFullscreen = true;
    $("[data-video]").append(frame);
  }

  const schema = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    sku: product.sku,
    description,
    image: Array.isArray(product.image_urls) ? product.image_urls : [],
    category: product.category,
    brand: { "@type": "Brand", name: "Bos Pangan" },
    offers: {
      "@type": "Offer",
      url: canonical,
      priceCurrency: "IDR",
      price: Number(product.price || 0),
      availability: Number(product.stock) > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      itemCondition: "https://schema.org/NewCondition"
    }
  };
  const script = document.createElement("script");
  script.type = "application/ld+json";
  script.textContent = JSON.stringify(schema);
  document.head.append(script);

  const { data: related } = await db.from("products")
    .select("name,slug,price,unit,image_urls")
    .eq("is_published", true).eq("category", product.category)
    .neq("id", product.id).order("created_at", { ascending: false }).limit(4);
  renderRelated(related || []);
  $("[data-product-message]").classList.add("hidden");
  $("[data-product]").classList.remove("hidden");
}
render().catch(error => fail("Produk gagal dimuat. Silakan coba kembali. " + (error?.message || "")));
