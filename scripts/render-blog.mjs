function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}
function safeUrl(value) {
  const s = String(value || "").trim();
  return /^https?:\/\//i.test(s) || /^\/(?!\/)/.test(s) || /^#/.test(s) ? s : "#";
}
function inlineMarkdown(text) {
  const slots = [];
  const hold = html => {
    const key = "\u0000" + slots.length + "\u0000";
    slots.push(html);
    return key;
  };
  let s = String(text ?? "");
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, alt, url, title) =>
    hold('<img src="' + esc(safeUrl(url)) + '" alt="' + esc(alt) + '"' +
      (title ? ' title="' + esc(title) + '"' : '') + ' loading="lazy" decoding="async">'));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, label, url, title) => {
    const href = safeUrl(url);
    const external = /^https?:\/\//i.test(href) && !/^https?:\/\/(www\.)?bospangan\.com\//i.test(href);
    return hold('<a href="' + esc(href) + '"' + (title ? ' title="' + esc(title) + '"' : '') +
      (external ? ' target="_blank" rel="noopener noreferrer"' : '') + '>' + esc(label) + '</a>');
  });
  s = esc(s);
  s = s.replace(/\x60([^\x60]+)\x60/g, "<code>$1</code>");
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, n) => slots[Number(n)] || "");
}
function markdownToHtml(markdown) {
  const lines = String(markdown || "").replace(/\r/g, "").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }
    let match = line.match(/^(#{1,6})\s+(.+)$/);
    if (match) {
      const level = match[1].length;
      out.push("<h" + level + ">" + inlineMarkdown(match[2]) + "</h" + level + ">");
      i++; continue;
    }
    if (/^[-*_]{3,}$/.test(line)) { out.push("<hr>"); i++; continue; }
    if (/^>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quote.push(inlineMarkdown(lines[i].trim().replace(/^>\s?/, "")));
        i++;
      }
      out.push("<blockquote><p>" + quote.join("<br>") + "</p></blockquote>");
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length) {
        const current = lines[i].trim();
        if (!current) {
          let next = i + 1;
          while (next < lines.length && !lines[next].trim()) next++;
          if (next < lines.length && /^[-*]\s+/.test(lines[next].trim())) { i = next; continue; }
          break;
        }
        if (!/^[-*]\s+/.test(current)) break;
        items.push("<li>" + inlineMarkdown(current.replace(/^[-*]\s+/, "")) + "</li>");
        i++;
      }
      out.push("<ul>" + items.join("") + "</ul>");
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length) {
        const current = lines[i].trim();
        if (!current) {
          let next = i + 1;
          while (next < lines.length && !lines[next].trim()) next++;
          if (next < lines.length && /^\d+\.\s+/.test(lines[next].trim())) { i = next; continue; }
          break;
        }
        if (!/^\d+\.\s+/.test(current)) break;
        items.push("<li>" + inlineMarkdown(current.replace(/^\d+\.\s+/, "")) + "</li>");
        i++;
      }
      out.push("<ol>" + items.join("") + "</ol>");
      continue;
    }
    const paragraph = [line];
    i++;
    while (i < lines.length && lines[i].trim() &&
      !/^#{1,6}\s+/.test(lines[i].trim()) &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^>\s?/.test(lines[i].trim()) &&
      !/^[-*_]{3,}$/.test(lines[i].trim())) {
      paragraph.push(lines[i].trim());
      i++;
    }
    out.push("<p>" + inlineMarkdown(paragraph.join(" ")) + "</p>");
  }
  return out.join("\n");
}
function safeStoredHtml(html) {
  return String(html || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>/gi, "")
    .replace(/<object\b[^>]*>[\s\S]*?<\/object\s*>/gi, "")
    .replace(/<embed\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(href|src)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi, ' $1="#"');
}

function decodeHeadingText(value) {
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…" };
  return String(value).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (full, entity) => {
    if (entity[0] !== "#") return entities[entity.toLowerCase()] ?? full;
    const number = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return Number.isInteger(number) && number > 0 && number <= 0x10ffff &&
      !(number >= 0xd800 && number <= 0xdfff) ? String.fromCodePoint(number) : full;
  });
}

function withTableOfContents(content) {
  const idPattern = /\s+id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/i;
  const ids = new Map();
  for (const tag of content.matchAll(/<[a-z][\w:-]*(?:"[^"]*"|'[^']*'|[^'">])*?>/gi)) {
    const match = tag[0].match(idPattern);
    if (!match) continue;
    const id = decodeHeadingText(match[1] ?? match[2] ?? match[3]);
    ids.set(id, (ids.get(id) || 0) + 1);
  }
  const used = new Set(ids.keys());
  const items = [];
  const updated = content.replace(
    /<!--[\s\S]*?-->|<(pre|code|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>|<h([23])\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/h\2\s*>/gi,
    (full, ignored, level, attrs, inner) => {
      if (!level) return full;
      const label = decodeHeadingText(inner.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
      if (!label || /^(daftar isi|table of contents|isi artikel)$/i.test(label)) return full;
      const existing = attrs.match(idPattern);
      let id = existing ? decodeHeadingText(existing[1] ?? existing[2] ?? existing[3]) : "";
      if (id && !/\s/.test(id) && ids.get(id) === 1) {
        items.push({ level: Number(level), label, id });
        return full;
      }
      const base = label.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "bagian";
      id = base;
      let suffix = 2;
      while (used.has(id)) id = base + "-" + suffix++;
      used.add(id);
      items.push({ level: Number(level), label, id });
      return "<h" + level + attrs.replace(idPattern, "") + ' id="' + esc(id) + '">' + inner + "</h" + level + ">";
    }
  );
  if (!items.length) return { toc: "", content };
  // Retain an explicit, authored navigation if it already contains valid fragment links.
  const manual = content.match(/<(nav|div|details)\b[^>]*\bclass\s*=\s*(?:"[^"]*\b(?:toc|article-toc|table-of-contents)\b[^"]*"|'[^']*\b(?:toc|article-toc|table-of-contents)\b[^']*')[^>]*>[\s\S]*?<\/\1\s*>/i);
  if (manual && /href\s*=\s*["']#[^"']+["']/i.test(manual[0])) return { toc: "", content: updated };
  const groups = [];
  let current = null;
  for (const item of items) {
    if (item.level === 2 || !current) {
      current = { ...item, children: [] };
      groups.push(current);
    } else {
      current.children.push(item);
    }
  }
  const link = item => '<a href="#' + esc(encodeURIComponent(item.id)) + '">' + esc(item.label) + "</a>";
  const list = groups.map(item => "<li>" + link(item) +
    (item.children.length ? "<ul>" + item.children.map(child => "<li>" + link(child) + "</li>").join("") + "</ul>" : "") +
    "</li>").join("");
  const toc = '<nav class="bp-article-toc" aria-label="Daftar isi artikel">' +
    '<details open><summary>Daftar isi</summary><ul>' + list + "</ul></details></nav>\n";
  return { toc, content: updated };
}

export function renderArticle(article) {
  const slug = String(article.slug || "");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error("Slug tidak valid: " + slug);
  const canonicalDefault = "https://bospangan.com/blog/" + slug + "/";
  const title = article.title || "Artikel Bos Pangan";
  const description = article.seo_description || article.excerpt || "";
  const image = article.cover_image_url || article.featured_image_url || "";
  let seoMetadata = article.seo_metadata || {};
  if (typeof seoMetadata === "string") { try { seoMetadata = JSON.parse(seoMetadata); } catch { seoMetadata = {}; } }
  const schemaSettings = seoMetadata.schema || {};
  const social = seoMetadata.social || {};
  const advanced = seoMetadata.advanced || {};
  const candidate = String(advanced.canonicalUrl || "").trim();
  const canonical = /^https:\/\/[^\s"'<>]+$/i.test(candidate) ? candidate : canonicalDefault;
  const robots = (advanced.noIndex ? "noindex" : "index") + "," + (advanced.noFollow ? "nofollow" : "follow") + ",max-image-preview:large";
  const schemaType = ["Article", "BlogPosting", "NewsArticle"].includes(schemaSettings.type) ? schemaSettings.type : "Article";
  const ogTitle = social.ogTitle || article.seo_title || title;
  const ogDescription = social.ogDescription || description;
  const ogImage = social.ogImage || image;
  const twitterTitle = social.twitterTitle || article.seo_title || title;
  const twitterDescription = social.twitterDescription || description;
  const twitterImage = social.twitterImage || ogImage;
  const sourceContent = article.content_html && article.content_html.trim()
    ? safeStoredHtml(article.content_html)
    : markdownToHtml(article.content_markdown || "");
  if (!sourceContent.trim()) throw new Error("Konten kosong: " + slug);
  const { toc, content } = withTableOfContents(sourceContent);
  const date = article.published_at
    ? new Date(article.published_at).toLocaleDateString("id-ID", {
        day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta"
      })
    : "";
  const schema = {
    "@context": "https://schema.org",
    "@type": schemaType,
    headline: title,
    description,
    datePublished: article.published_at,
    dateModified: article.updated_at || article.published_at,
    mainEntityOfPage: canonical,
    author: { "@type": "Person", name: schemaSettings.author || "Bos Pangan" },
    publisher: { "@type": "Organization", name: "Bos Pangan", url: "https://bospangan.com/" },
    ...(ogImage ? { image: [ogImage] } : {})
  };
  if (schemaSettings.breadcrumb !== false) {
    schema.breadcrumb = { "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "Beranda", item: "https://bospangan.com/" },
      { "@type": "ListItem", position: 2, name: "Blog", item: "https://bospangan.com/blog/" },
      { "@type": "ListItem", position: 3, name: title, item: canonical }
    ]};
  }
  return '<!doctype html>\n<html lang="id">\n<head>\n' +
    '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n' +
    '<meta name="robots" content="' + esc(robots) + '">\n' +
    '<title>' + esc(article.seo_title || title) + '</title>\n' +
    '<meta name="description" content="' + esc(description) + '">\n' +
    '<link rel="canonical" href="' + esc(canonical) + '">\n' +
    '<meta property="og:type" content="article">\n<meta property="og:site_name" content="Bos Pangan">\n<meta property="og:locale" content="id_ID">\n' +
    '<meta property="og:title" content="' + esc(ogTitle) + '">\n' +
    '<meta property="og:description" content="' + esc(ogDescription) + '">\n<meta property="og:url" content="' + esc(canonical) + '">\n' +
    (ogImage ? '<meta property="og:image" content="' + esc(ogImage) + '">\n' : '') +
    '<meta name="twitter:card" content="' + (twitterImage ? "summary_large_image" : "summary") + '">\n' +
    '<meta name="twitter:title" content="' + esc(twitterTitle) + '">\n<meta name="twitter:description" content="' + esc(twitterDescription) + '">\n' +
    (twitterImage ? '<meta name="twitter:image" content="' + esc(twitterImage) + '">\n' : '') +
    '<script type="application/ld+json">' + JSON.stringify(schema).replace(/</g, "\\u003c") + '</script>\n' +
    '<style>\n' +
    '*,*::before,*::after{box-sizing:border-box}body{margin:0;background:#fbfcf8;color:#20372a;font:18px/1.8 Georgia,serif}header{background:#0d461a;color:#fff;padding:18px max(4%,calc((100% - 1120px)/2));font:700 14px/1.4 system-ui,sans-serif}header a{color:#fff;text-decoration:none}.wrap{max-width:820px;width:92%;margin:36px auto 72px}.back{display:inline-block;margin-bottom:16px;color:#0d461a;font:600 15px system-ui,sans-serif}.category,.meta{font:13px/1.5 system-ui,sans-serif;color:#68766c}.category{color:#b51d25;font-weight:800;text-transform:uppercase;margin:10px 0}.meta{margin:14px 0 22px}h1{font:700 clamp(34px,6vw,56px)/1.12 Georgia,serif;letter-spacing:-.025em;margin:10px 0 18px}.excerpt{font:18px/1.65 system-ui,sans-serif;color:#52675a;border-left:4px solid #cf1b1d;padding-left:16px;margin:20px 0 26px}.cover{display:block;width:100%;max-height:470px;object-fit:cover;border-radius:14px;margin:24px 0}.content{overflow-wrap:anywhere}.content p{margin:0 0 1.25em}.content h2{font:700 clamp(25px,4vw,34px)/1.2 Georgia,serif;margin:1.7em 0 .65em}.content h3{font:700 clamp(21px,3vw,27px)/1.25 Georgia,serif;margin:1.5em 0 .6em}.content ul,.content ol{padding-left:1.5em;margin:0 0 1.3em}.content li{margin:.35em 0}.content img{display:block;max-width:100%;height:auto;border-radius:12px;margin:20px auto}.content a{color:#0d6a3a;text-decoration:underline;text-underline-offset:3px}.content blockquote{margin:1.4em 0;padding:12px 18px;border-left:4px solid #cf1b1d;background:#f2f5ee}.content code{background:#eef1eb;border-radius:4px;padding:2px 5px;font:.9em ui-monospace,monospace}.related{margin-top:44px;padding-top:22px;border-top:1px solid #dce5dc}.related a{color:#0d461a}.related .brand{font:700 14px system-ui,sans-serif}@media(max-width:600px){body{font-size:17px}.wrap{margin-top:25px}header{padding:16px 4%}}\n' +
    '.bp-article-toc{margin:24px 0 30px;padding:16px 22px;background:#f2f6ef;border:1px solid #d5e2d4;border-left:4px solid #0d461a;border-radius:12px;font:15px/1.6 system-ui,sans-serif;overflow-wrap:anywhere}.bp-article-toc summary{cursor:pointer;color:#0d461a;font-weight:800;font-size:17px}.bp-article-toc ul{padding-left:1.3em;margin:10px 0 0}.bp-article-toc ul ul{margin:3px 0 7px;list-style-type:circle}.bp-article-toc li{margin:5px 0}.bp-article-toc a{color:#0d5f34;text-decoration:underline;text-underline-offset:3px}.bp-article-toc a:hover{color:#123b22}.bp-article-toc a:focus-visible,.bp-article-toc summary:focus-visible{outline:2px solid #0d461a;outline-offset:3px}.content h2[id],.content h3[id]{scroll-margin-top:24px}@media(max-width:600px){.bp-article-toc{padding:14px 15px;font-size:14px}.bp-article-toc summary{font-size:16px}.bp-article-toc li{margin:7px 0}}\n</style>\n</head>\n<body>\n<header><a href="/">BOS PANGAN · JUARA PANGAN LOKAL</a></header>\n<main class="wrap">\n<a class="back" href="/blog/">← Semua Artikel</a>\n<article>\n<div class="category">' + esc(article.category || "Blog") + '</div>\n<h1>' + esc(title) + '</h1>\n<div class="meta">Bos Pangan · ' + esc(date) + '</div>\n' +
    (image ? '<img class="cover" src="' + esc(image) + '" alt="' + esc(article.cover_image_alt || article.featured_image_alt || title) + '" fetchpriority="high">\n' : '') +
    (article.excerpt ? '<p class="excerpt">' + esc(article.excerpt) + '</p>\n' : '') +
    toc + '<div class="content">\n' + content + '\n</div>\n</article>\n' +
    '<nav class="related" aria-label="Navigasi artikel"><a href="/blog/">← Kembali ke daftar Blog</a><p class="brand">BOS PANGAN · JUARA PANGAN LOKAL</p></nav>\n' +
    '</main>\n</body>\n</html>\n<!-- GENERATED_BY_BOS_PANGAN_BLOG_BUILD -->\n';
}
