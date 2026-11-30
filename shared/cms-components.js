// Disom Baha CMS component library: shared by the live site (page.html) and
// the admin's Website Builder, so the builder shows exactly what visitors get.
//
// A page is {v: 1, title, seo, sections: [node]}; a node is
// {type, id, props, style: {desktop|tablet|mobile: {...}}, hidden?, name?}.
// Every component declares its fields (which the builder turns into its
// property panel), defaults, and render(). Nothing a page stores is ever
// executed: text is escaped, links and images must be safe addresses, and
// style values are picked from fixed lists that map to the site's tokens.
(() => {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  // Same rules as cms_safe_link() in the database.
  const LINK_RE = /^(https:\/\/[^\s"'<>]+|\/[A-Za-z0-9/_.~%-]*([?#][^\s"'<>]*)?|#[A-Za-z0-9_-]*|[a-z0-9-]+\.html([?#][^\s"'<>]*)?|\?[^\s"'<>]*|mailto:[^\s"'<>]+@[^\s"'<>]+|tel:\+?[0-9 -]{3,20})$/;
  const IMAGE_RE = /^(https:\/\/[^\s"'()<>]+|assets\/[A-Za-z0-9._/-]+)$/;
  const safeLink = (v) => (LINK_RE.test(String(v || "").trim()) ? String(v).trim() : "");
  const safeImage = (v) => (IMAGE_RE.test(String(v || "").trim()) ? String(v).trim() : "");
  // *word* → italic accent (the site's headline style), new line → <br>.
  const rich = (v) => esc(v).replace(/\*([^*\n]+)\*/g, "<em>$1</em>").replace(/\r?\n/g, "<br>");
  const paras = (v) => String(v || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${rich(p)}</p>`).join("");
  const money = (n) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(n) || 0);
  // Inline-edit hook, only in the builder / visual editor.
  const ed = (ctx, path) => (ctx.editable ? ` data-edit="${esc(path)}"` : "");
  const edImg = (ctx, path) => (ctx.editable ? ` data-edit-image="${esc(path)}"` : "");

  function button(ctx, props, prefix = "button") {
    const label = props[`${prefix}Label`];
    const link = safeLink(props[`${prefix}Link`]);
    if (!label) return "";
    const cls = props[`${prefix}Style`] === "outline" ? "button cms-btn-outline" : "button button-dark";
    return `<a class="${cls}" href="${esc(link || "#")}"${ed(ctx, `${prefix}Label`)}>${esc(label)} <span aria-hidden="true">→</span></a>`;
  }
  const img = (ctx, src, alt, path, cls = "") => {
    const s = safeImage(src);
    if (!s) return ctx.editable ? `<div class="cms-img-empty ${cls}"${edImg(ctx, path)}>Add an image</div>` : "";
    return `<img class="${cls}" src="${esc(s)}" alt="${esc(alt || "")}" loading="lazy"${edImg(ctx, path)}>`;
  };

  // Field helpers for the property panel.
  const F = {
    text: (key, label, extra = {}) => ({ key, label, type: "text", ...extra }),
    area: (key, label, extra = {}) => ({ key, label, type: "textarea", ...extra }),
    link: (key, label) => ({ key, label, type: "link" }),
    image: (key, label) => ({ key, label, type: "image" }),
    select: (key, label, options) => ({ key, label, type: "select", options }),
    number: (key, label, min, max) => ({ key, label, type: "number", min, max }),
    list: (key, label, fields, itemLabel) => ({ key, label, type: "list", fields, itemLabel }),
  };
  const buttonFields = (prefix = "button", label = "Button") => [
    F.text(`${prefix}Label`, `${label} text`), F.link(`${prefix}Link`, `${label} link`),
    F.select(`${prefix}Style`, `${label} style`, [["solid", "Solid green"], ["outline", "Outline"]]),
  ];

  const COMPONENTS = {
    hero: {
      label: "Hero banner", category: "Hero", icon: "image",
      defaults: { eyebrow: "Plants for a greener life", heading: "Bring *nature* home", text: "Premium indoor and outdoor plants for a greener, healthier life.", image: "", imageAlt: "", layout: "split", buttonLabel: "Shop plants", buttonLink: "index.html#shop", buttonStyle: "solid" },
      fields: [F.text("eyebrow", "Small heading"), F.area("heading", "Heading", { hint: "Wrap a word in *stars* for the green italic accent." }), F.area("text", "Text"), F.image("image", "Image"), F.text("imageAlt", "Image description"), F.select("layout", "Layout", [["split", "Text left, image right"], ["reverse", "Image left, text right"], ["cover", "Image behind text"], ["center", "Centred text, no image"]]), ...buttonFields()],
      render: (p, ctx) => `<div class="cms-hero cms-hero-${esc(p.layout || "split")}">
        <div class="cms-hero-copy">${p.eyebrow ? `<span class="eyebrow"${ed(ctx, "eyebrow")}>${esc(p.eyebrow)}</span>` : ""}<h1${ed(ctx, "heading")}>${rich(p.heading)}</h1>${p.text ? `<p${ed(ctx, "text")}>${rich(p.text)}</p>` : ""}${button(ctx, p)}</div>
        ${p.layout === "center" ? "" : `<div class="cms-hero-media">${img(ctx, p.image, p.imageAlt, "image")}</div>`}</div>`,
    },
    heading: {
      label: "Heading", category: "Content", icon: "pen",
      defaults: { eyebrow: "", text: "A plant for every *place*", level: "2" },
      fields: [F.text("eyebrow", "Small heading"), F.area("text", "Heading"), F.select("level", "Size", [["1", "Largest (H1)"], ["2", "Large (H2)"], ["3", "Medium (H3)"]])],
      render: (p, ctx) => { const h = ["1", "2", "3"].includes(String(p.level)) ? `h${p.level}` : "h2"; return `${p.eyebrow ? `<span class="eyebrow"${ed(ctx, "eyebrow")}>${esc(p.eyebrow)}</span>` : ""}<${h} class="cms-heading"${ed(ctx, "text")}>${rich(p.text)}</${h}>`; },
    },
    text: {
      label: "Text", category: "Content", icon: "file",
      defaults: { text: "Write something about your plants here.\n\nLeave an empty line to start a new paragraph." },
      fields: [F.area("text", "Text", { rows: 8, hint: "Empty line = new paragraph. *word* = italic." })],
      render: (p, ctx) => `<div class="cms-text"${ed(ctx, "text")}>${paras(p.text)}</div>`,
    },
    image: {
      label: "Image", category: "Content", icon: "image",
      defaults: { image: "", alt: "", caption: "", link: "" },
      fields: [F.image("image", "Image"), F.text("alt", "Description (for screen readers)"), F.text("caption", "Caption"), F.link("link", "Link (optional)")],
      render: (p, ctx) => { const pic = img(ctx, p.image, p.alt, "image", "cms-image"); const l = safeLink(p.link); return `<figure class="cms-figure">${l && !ctx.editable ? `<a href="${esc(l)}">${pic}</a>` : pic}${p.caption ? `<figcaption${ed(ctx, "caption")}>${esc(p.caption)}</figcaption>` : ""}</figure>`; },
    },
    "image-text": {
      label: "Image and text", category: "Content", icon: "builder",
      defaults: { eyebrow: "Our story", heading: "Grown with *care*", text: "Tell visitors what makes your plants special.", image: "", imageAlt: "", side: "left", buttonLabel: "", buttonLink: "", buttonStyle: "outline" },
      fields: [F.text("eyebrow", "Small heading"), F.area("heading", "Heading"), F.area("text", "Text", { rows: 5 }), F.image("image", "Image"), F.text("imageAlt", "Image description"), F.select("side", "Image side", [["left", "Image on the left"], ["right", "Image on the right"]]), ...buttonFields()],
      render: (p, ctx) => `<div class="cms-split ${p.side === "right" ? "is-right" : ""}"><div class="cms-split-media">${img(ctx, p.image, p.imageAlt, "image")}</div>
        <div class="cms-split-copy">${p.eyebrow ? `<span class="eyebrow"${ed(ctx, "eyebrow")}>${esc(p.eyebrow)}</span>` : ""}<h2${ed(ctx, "heading")}>${rich(p.heading)}</h2><div${ed(ctx, "text")}>${paras(p.text)}</div>${button(ctx, p)}</div></div>`,
    },
    button: {
      label: "Button", category: "Content", icon: "cursor",
      defaults: { buttonLabel: "Shop plants", buttonLink: "index.html#shop", buttonStyle: "solid" },
      fields: buttonFields(),
      render: (p, ctx) => `<div class="cms-button-row">${button(ctx, p)}</div>`,
    },
    features: {
      label: "Features & benefits", category: "Plant content", icon: "checkCircle",
      defaults: { heading: "Why plant people choose us", items: [{ title: "Healthy plants", text: "Fresh and well cared for." }, { title: "Safe packaging", text: "Boxed carefully for the journey." }, { title: "7-day promise", text: "Replacement if it arrives unwell." }] },
      fields: [F.text("heading", "Heading"), F.list("items", "Features", [F.text("title", "Title"), F.area("text", "Text")], "Feature")],
      render: (p, ctx) => `${p.heading ? `<h2 class="cms-heading"${ed(ctx, "heading")}>${rich(p.heading)}</h2>` : ""}<div class="cms-features">${(p.items || []).map((it, i) => `<div class="cms-feature"><span class="cms-feature-mark" aria-hidden="true">✳</span><h3${ed(ctx, `items.${i}.title`)}>${esc(it.title)}</h3><p${ed(ctx, `items.${i}.text`)}>${rich(it.text)}</p></div>`).join("")}</div>`,
    },
    "product-grid": {
      label: "Product grid", category: "Products", icon: "box",
      defaults: { heading: "Featured *plants*", source: "all", value: "", limit: 8 },
      fields: [F.text("heading", "Heading"), F.select("source", "Show", [["all", "All products on sale"], ["featured", "Featured plants"], ["category", "A category"], ["collection", "A collection"], ["tag", "Products with a tag"]]), F.text("value", "Category / collection / tag address", { hint: "e.g. indoor, best-sellers or gift" }), F.number("limit", "How many", 1, 48)],
      render: (p, ctx) => {
        const all = ctx.products || [];
        let list;
        if (p.source === "collection") list = (ctx.collections?.[p.value] || []).map((id) => all.find((x) => x.id === id)).filter(Boolean);
        else list = all.filter((x) => p.source === "featured" ? x.is_featured : p.source === "category" ? (x.categories || []).includes(p.value) : p.source === "tag" ? (x.tags || []).includes(p.value) : true);
        list = list.slice(0, Math.max(1, Math.min(48, Number(p.limit) || 8)));
        const cards = list.map((x) => `<a class="cms-product" href="product.html?product=${encodeURIComponent(x.id)}">${safeImage(x.image) ? `<img src="${esc(x.image)}" alt="${esc(x.name)}" loading="lazy">` : '<span class="cms-img-empty">No photo</span>'}<span class="cms-product-name">${esc(x.name)}</span><span class="cms-price">${x.compare_at_price > x.price ? `<s>${money(x.compare_at_price)}</s> ` : ""}${money(x.price)}</span></a>`).join("");
        return `${p.heading ? `<h2 class="cms-heading"${ed(ctx, "heading")}>${rich(p.heading)}</h2>` : ""}<div class="cms-products">${cards || `<p class="cms-empty">${ctx.productsLoaded === false ? "Loading plants…" : "No plants to show here yet."}</p>`}</div>`;
      },
    },
    "category-grid": {
      label: "Category grid", category: "Products", icon: "tag",
      defaults: { heading: "Shop by *category*", limit: 6 },
      fields: [F.text("heading", "Heading"), F.number("limit", "How many", 1, 24)],
      render: (p, ctx) => `${p.heading ? `<h2 class="cms-heading"${ed(ctx, "heading")}>${rich(p.heading)}</h2>` : ""}<div class="cms-categories">${(ctx.categories || []).filter((c) => !c.parent_id).slice(0, Number(p.limit) || 6).map((c) => `<a class="cms-category" href="index.html?category=${encodeURIComponent(c.slug)}#shop">${safeImage(c.image) ? `<img src="${esc(c.image)}" alt="" loading="lazy">` : ""}<span>${esc(c.name)}</span></a>`).join("") || '<p class="cms-empty">Add categories in Admin → Categories.</p>'}</div>`,
    },
    testimonials: {
      label: "Testimonials", category: "Marketing", icon: "chat",
      defaults: { heading: "Happy homes, *happy plants*", items: [{ quote: "My monstera arrived healthy and beautifully packed.", name: "A happy customer", place: "" }] },
      fields: [F.text("heading", "Heading"), F.list("items", "Testimonials", [F.area("quote", "Quote"), F.text("name", "Name"), F.text("place", "City")], "Testimonial")],
      render: (p, ctx) => `${p.heading ? `<h2 class="cms-heading"${ed(ctx, "heading")}>${rich(p.heading)}</h2>` : ""}<div class="cms-quotes">${(p.items || []).map((it, i) => `<figure class="cms-quote"><blockquote${ed(ctx, `items.${i}.quote`)}>“${esc(it.quote)}”</blockquote><figcaption><strong${ed(ctx, `items.${i}.name`)}>${esc(it.name)}</strong>${it.place ? ` · <span${ed(ctx, `items.${i}.place`)}>${esc(it.place)}</span>` : ""}</figcaption></figure>`).join("")}</div>`,
    },
    faq: {
      label: "FAQ", category: "Content", icon: "help",
      defaults: { heading: "Questions, *answered*", items: [{ q: "Do you deliver across India?", a: "Yes. We confirm delivery to your PIN code on WhatsApp before you pay." }] },
      fields: [F.text("heading", "Heading"), F.list("items", "Questions", [F.text("q", "Question"), F.area("a", "Answer")], "Question")],
      render: (p, ctx) => `${p.heading ? `<h2 class="cms-heading"${ed(ctx, "heading")}>${rich(p.heading)}</h2>` : ""}<div class="cms-faq">${(p.items || []).map((it, i) => `<details${ctx.editable ? " open" : ""}><summary${ed(ctx, `items.${i}.q`)}>${esc(it.q)}</summary><div${ed(ctx, `items.${i}.a`)}>${paras(it.a)}</div></details>`).join("")}</div>`,
    },
    cta: {
      label: "Call to action", category: "Marketing", icon: "send",
      defaults: { heading: "Plant questions? We're here to *help*.", text: "Chat with our plant concierge on WhatsApp.", buttonLabel: "Chat with us", buttonLink: "index.html#story", buttonStyle: "solid" },
      fields: [F.area("heading", "Heading"), F.area("text", "Text"), ...buttonFields()],
      render: (p, ctx) => `<div class="cms-cta"><div><h2${ed(ctx, "heading")}>${rich(p.heading)}</h2>${p.text ? `<p${ed(ctx, "text")}>${rich(p.text)}</p>` : ""}</div>${button(ctx, p)}</div>`,
    },
    video: {
      label: "Video", category: "Content", icon: "monitor",
      defaults: { url: "", title: "Video" },
      fields: [F.text("url", "YouTube or Vimeo address"), F.text("title", "Title (for screen readers)")],
      render: (p, ctx) => {
        const u = String(p.url || "");
        const yt = u.match(/^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([A-Za-z0-9_-]{6,20})/);
        const vm = u.match(/^https:\/\/(?:www\.)?vimeo\.com\/(\d{4,12})/);
        const src = yt ? `https://www.youtube-nocookie.com/embed/${yt[1]}` : vm ? `https://player.vimeo.com/video/${vm[1]}` : "";
        if (!src) return `<p class="cms-empty">Paste a YouTube or Vimeo link.</p>`;
        return `<div class="cms-video">${ctx.editable ? `<div class="cms-video-cover">▶ ${esc(p.title || "Video")}</div>` : `<iframe src="${esc(src)}" title="${esc(p.title || "Video")}" loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe>`}</div>`;
      },
    },
    spacer: {
      label: "Spacer", category: "Layout", icon: "sliders",
      defaults: { size: "md", line: "no" },
      fields: [F.select("size", "Height", [["sm", "Small"], ["md", "Medium"], ["lg", "Large"]]), F.select("line", "Divider line", [["no", "No line"], ["yes", "Thin line"]])],
      render: (p) => `<div class="cms-spacer cms-spacer-${esc(["sm", "md", "lg"].includes(p.size) ? p.size : "md")}">${p.line === "yes" ? "<hr>" : ""}</div>`,
    },
  };

  // ─── Style: per device, picked from fixed lists that map to the tokens ───
  const PAD = { none: "0", sm: "24px", md: "48px", lg: "80px", xl: "120px" };
  const BG = { none: "transparent", bg: "var(--color-bg)", surface: "var(--color-surface)", "surface-alt": "var(--color-surface-alt)", "surface-warm": "var(--color-surface-warm)", "sage-light": "var(--color-sage-light)", primary: "var(--color-primary)", accent: "var(--color-accent)" };
  const INK = { text: "var(--color-text)", "on-primary": "var(--color-on-primary)", primary: "var(--color-primary)", accent: "var(--color-accent)", muted: "var(--color-text-muted)" };
  const WIDTH = { narrow: "760px", normal: "1120px", wide: "1320px", full: "none" };
  const SCALE = { sm: ".85", md: "1", lg: "1.15", xl: "1.3" };
  const RADIUS = { none: "0", sm: "8px", md: "16px", lg: "28px" };
  const STYLE_FIELDS = [
    { key: "padTop", label: "Space above", options: Object.keys(PAD) },
    { key: "padBottom", label: "Space below", options: Object.keys(PAD) },
    { key: "bg", label: "Background", options: [...Object.keys(BG), "custom"] },
    { key: "bgColor", label: "Custom background", type: "color" },
    { key: "ink", label: "Text colour", options: ["auto", ...Object.keys(INK)] },
    { key: "align", label: "Alignment", options: ["left", "center", "right"] },
    { key: "width", label: "Content width", options: Object.keys(WIDTH) },
    { key: "scale", label: "Text size", options: Object.keys(SCALE) },
    { key: "radius", label: "Rounded corners", options: Object.keys(RADIUS) },
    { key: "hide", label: "Hide on this device", type: "toggle" },
  ];
  const DEVICES = [["desktop", ""], ["tablet", "@media (max-width: 1000px)"], ["mobile", "@media (max-width: 720px)"]];

  function isDark(hex) {
    const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(hex || ""));
    if (!m) return false;
    const h = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1];
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.35;
  }

  function declarations(s) {
    const d = [];
    if (s.padTop in PAD) d.push(`padding-top:${PAD[s.padTop]}`);
    if (s.padBottom in PAD) d.push(`padding-bottom:${PAD[s.padBottom]}`);
    if (s.bg === "custom" && /^#[0-9a-fA-F]{3,8}$/.test(s.bgColor || "")) d.push(`background:${s.bgColor}`);
    else if (s.bg in BG) d.push(`background:${BG[s.bg]}`);
    // "auto" text colour stays readable on dark backgrounds.
    const dark = s.bg === "primary" || s.bg === "accent" || (s.bg === "custom" && isDark(s.bgColor));
    const ink = s.ink in INK ? s.ink : dark ? "on-primary" : s.bg === "custom" ? "text" : null;
    if (ink) d.push(`--cms-ink:${INK[ink]};color:${INK[ink]}`);
    if (["left", "center", "right"].includes(s.align)) d.push(`text-align:${s.align};--cms-justify:${s.align === "center" ? "center" : s.align === "right" ? "flex-end" : "flex-start"}`);
    if (s.width in WIDTH) d.push(`--cms-width:${WIDTH[s.width]}`);
    if (s.scale in SCALE) d.push(`--cms-scale:${SCALE[s.scale]}`);
    if (s.radius in RADIUS) d.push(`--cms-radius:${RADIUS[s.radius]}`);
    if (s.hide === true) d.push("display:none");
    else if (s.hide === false) d.push("display:block");
    return d.join(";");
  }

  function pageCss(doc) {
    const rules = [];
    (doc.sections || []).forEach((node) => {
      DEVICES.forEach(([dev, media]) => {
        const s = node.style?.[dev];
        if (!s) return;
        const decl = declarations(s);
        if (!decl) return;
        const sel = `.cms-node[data-node="${String(node.id).replace(/[^A-Za-z0-9_-]/g, "")}"]`;
        let rule = `${sel}{${decl}}`;
        // Dark buttons on a dark background turn light.
        if (s.bg === "primary" || s.bg === "accent" || (s.bg === "custom" && isDark(s.bgColor))) rule += `${sel} .button-dark{background:var(--color-on-primary);color:var(--color-primary)}${sel} h1 em,${sel} h2 em{color:var(--color-sage-light)}`;
        rules.push(media ? `${media}{${rule}}` : rule);
      });
    });
    return rules.join("\n");
  }

  function renderNode(node, ctx = {}) {
    const def = COMPONENTS[node.type];
    const id = String(node.id).replace(/[^A-Za-z0-9_-]/g, "");
    if (!def) return ctx.editable ? `<section class="cms-node cms-unknown" data-node="${id}"><p class="cms-empty">Unknown section “${esc(node.type)}”.</p></section>` : "";
    if (node.hidden && !ctx.editable) return "";
    const props = { ...def.defaults, ...(node.props || {}) };
    return `<section class="cms-node cms-${esc(node.type)}${node.hidden ? " is-hidden-node" : ""}" data-node="${id}"><div class="cms-inner">${def.render(props, ctx)}</div></section>`;
  }

  const renderPage = (doc, ctx = {}) => (doc.sections || []).map((n) => renderNode(n, ctx)).join("");

  // Product grids that show a collection need its product ids first.
  const collectionsUsed = (doc) => [...new Set((doc.sections || []).filter((n) => n.type === "product-grid" && n.props?.source === "collection" && n.props?.value).map((n) => n.props.value))];

  let uid = 0;
  const newId = (type) => `${type.replace(/[^a-z0-9]/g, "").slice(0, 10)}-${Date.now().toString(36)}${(uid++).toString(36)}`.slice(0, 40);
  const createNode = (type) => ({ type, id: newId(type), v: 1, props: JSON.parse(JSON.stringify(COMPONENTS[type].defaults)), style: { desktop: { padTop: "md", padBottom: "md" } } });

  window.DisomCMS = { COMPONENTS, STYLE_FIELDS, DEVICES, esc, rich, safeLink, safeImage, renderNode, renderPage, pageCss, collectionsUsed, createNode, newId };
})();
