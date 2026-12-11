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
  const safeImage = (v) => (IMAGE_RE.test(String(v || "").trim()) ? (window.disomImage || String)(String(v).trim()) : "");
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
    toggle: (key, label, extra = {}) => ({ key, label, type: "toggle", ...extra }),
  };
  // Where a section's products come from (Product grid, Product slider, Featured products).
  const SOURCE = [["all", "All products on sale"], ["featured", "Featured plants"], ["category", "A category"], ["collection", "A collection"], ["tag", "Products with a tag"]];
  const sourceFields = () => [F.select("source", "Show", SOURCE), F.text("value", "Category / collection / tag address", { hint: "e.g. indoor, best-sellers or gift" }), F.number("limit", "How many", 1, 48)];
  function pickProducts(p, ctx) {
    const all = ctx.products || [];
    let list;
    if (p.source === "collection") list = (ctx.collections?.[p.value] || []).map((id) => all.find((x) => x.id === id)).filter(Boolean);
    else list = all.filter((x) => p.source === "featured" ? x.is_featured : p.source === "category" ? (x.categories || []).includes(p.value) : p.source === "tag" ? (x.tags || []).includes(p.value) : true);
    return list.slice(0, Math.max(1, Math.min(48, Number(p.limit) || 8)));
  }
  const productCard = (x) => `<a class="cms-product" href="product.html?product=${encodeURIComponent(x.id)}">${safeImage(x.image) ? `<img src="${esc(safeImage(x.image))}" alt="${esc(x.name)}" loading="lazy">` : '<span class="cms-img-empty">No photo</span>'}<span class="cms-product-name">${esc(x.name)}</span><span class="cms-price">${x.compare_at_price > x.price ? `<s>${money(x.compare_at_price)}</s> ` : ""}${money(x.price)}</span></a>`;
  const heading = (ctx, p) => (p.heading ? `<h2 class="cms-heading"${ed(ctx, "heading")}>${rich(p.heading)}</h2>` : "");
  const emptyNote = (ctx, loading, none) => `<p class="cms-empty">${ctx.productsLoaded === false ? loading : none}</p>`;
  const buttonFields = (prefix = "button", label = "Button") => [
    F.text(`${prefix}Label`, `${label} text`), F.link(`${prefix}Link`, `${label} link`),
    F.select(`${prefix}Style`, `${label} style`, [["solid", "Solid green"], ["outline", "Outline"]]),
  ];

  // WordPress (Gutenberg) blocks keep their saved HTML. Only plain content
  // tags and attributes survive: no scripts, frames, forms or event handlers.
  const WP_TAGS = new Set("p h1 h2 h3 h4 h5 h6 ul ol li a strong em b i u s sub sup br hr blockquote cite figure figcaption img picture source div span table thead tbody tfoot tr th td caption code pre mark small details summary abbr time".split(" "));
  const WP_ATTRS = new Set(["class", "href", "src", "srcset", "sizes", "alt", "title", "width", "height", "target", "rel", "colspan", "rowspan", "style", "loading", "datetime", "id", "open", "start", "reversed", "type"]);
  function sanitizeWpHtml(html) {
    const raw = String(html || "");
    if (typeof document === "undefined" || !document.createElement) return esc(raw.replace(/<[^>]*>/g, " "));
    const tpl = document.createElement("template");
    tpl.innerHTML = raw;
    const clean = (node) => {
      [...node.childNodes].forEach((child) => {
        if (child.nodeType === 8) { child.remove(); return; }
        if (child.nodeType !== 1) return;
        const tag = child.tagName.toLowerCase();
        if (!WP_TAGS.has(tag)) { if (["script", "style", "iframe", "object", "embed", "form", "input", "button", "textarea", "select", "svg", "math", "template", "link", "meta", "base"].includes(tag)) child.remove(); else { clean(child); child.replaceWith(...child.childNodes); } return; }
        [...child.attributes].forEach((a) => {
          const name = a.name.toLowerCase();
          const v = a.value;
          const bad = !WP_ATTRS.has(name)
            || ((name === "href") && !safeLink(v))
            || ((name === "src" || name === "srcset") && !/^(https:\/\/|\/|[a-z0-9._-]+\/)[^"'<>\s]*( [0-9.]+[wx])?(, ?(https:\/\/|\/)[^"'<>\s]* [0-9.]+[wx])*$/i.test(v.trim()))
            || (name === "style" && /expression|javascript:|url\(\s*['"]?\s*(?!https:\/\/|\/)/i.test(v))
            || (name === "target" && v !== "_blank")
            || (name === "id" && !ANCHOR_RE.test(v));
          if (bad) child.removeAttribute(a.name);
        });
        if (tag === "a" && child.getAttribute("target") === "_blank") child.setAttribute("rel", "noopener noreferrer");
        clean(child);
      });
    };
    clean(tpl.content);
    return tpl.innerHTML;
  }

  const COMPONENTS = {
    "wp-block": {
      label: "WordPress block", category: "WordPress", icon: "file", wordpress: true,
      defaults: { html: "" }, fields: [],
      render: (p) => `<div class="cms-wp entry-content">${sanitizeWpHtml(p.html)}</div>`,
    },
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
      label: "Product grid", category: "Shop", icon: "box",
      defaults: { heading: "Featured *plants*", source: "all", value: "", limit: 8 },
      fields: [F.text("heading", "Heading"), ...sourceFields()],
      render: (p, ctx) => `${heading(ctx, p)}<div class="cms-products">${pickProducts(p, ctx).map(productCard).join("") || emptyNote(ctx, "Loading plants…", "No plants to show here yet.")}</div>`,
    },
    "category-grid": {
      label: "Category showcase", category: "Shop", icon: "tag",
      defaults: { heading: "Shop by *category*", limit: 6, layout: "tiles", parent: "" },
      fields: [F.text("heading", "Heading"), F.select("layout", "Layout", [["tiles", "Photo tiles"], ["circles", "Round photos"], ["list", "Simple list"]]), F.text("parent", "Only inside this category (address)", { hint: "Leave empty for the main categories" }), F.number("limit", "How many", 1, 24)],
      render: (p, ctx) => {
        const parent = p.parent ? (ctx.categories || []).find((c) => c.slug === p.parent)?.id : null;
        const cats = (ctx.categories || []).filter((c) => (parent ? c.parent_id === parent : !c.parent_id)).slice(0, Number(p.limit) || 6);
        const layout = ["tiles", "circles", "list"].includes(p.layout) ? p.layout : "tiles";
        return `${heading(ctx, p)}<div class="cms-categories cms-cat-${layout}">${cats.map((c) => `<a class="cms-category" href="index.html?category=${encodeURIComponent(c.slug)}#shop">${safeImage(c.image) && layout !== "list" ? `<img src="${esc(c.image)}" alt="" loading="lazy">` : ""}<span>${esc(c.name)}</span></a>`).join("") || '<p class="cms-empty">Add categories in Admin → Categories.</p>'}</div>`;
      },
    },
    "featured-products": {
      label: "Featured products", category: "Shop", icon: "star",
      defaults: { heading: "Our *favourites*", source: "featured", value: "", limit: 4, buttonLabel: "Shop all plants", buttonLink: "index.html#shop", buttonStyle: "outline" },
      fields: [F.text("heading", "Heading"), ...sourceFields(), ...buttonFields()],
      render: (p, ctx) => `${heading(ctx, p)}<div class="cms-products cms-products-featured">${pickProducts(p, ctx).map(productCard).join("") || emptyNote(ctx, "Loading plants…", "Mark plants as featured in Admin → Products.")}</div>${p.buttonLabel ? `<div class="cms-button-row">${button(ctx, p)}</div>` : ""}`,
    },
    "product-slider": {
      label: "Product slider", category: "Shop", icon: "box",
      defaults: { heading: "New *arrivals*", source: "all", value: "", limit: 10, perView: "4" },
      fields: [F.text("heading", "Heading"), ...sourceFields(), F.select("perView", "Cards visible on desktop", [["3", "3"], ["4", "4"], ["5", "5"]])],
      render: (p, ctx) => `<div class="cms-slider-head">${heading(ctx, p)}<div class="cms-slider-nav"><button type="button" class="cms-slide-btn" data-slide="-1" aria-label="Previous plants">←</button><button type="button" class="cms-slide-btn" data-slide="1" aria-label="Next plants">→</button></div></div><div class="cms-slider cms-per-${esc(["3", "4", "5"].includes(String(p.perView)) ? p.perView : "4")}" tabindex="0" aria-label="${esc(String(p.heading || "Plants").replace(/\*/g, ""))}">${pickProducts(p, ctx).map(productCard).join("") || emptyNote(ctx, "Loading plants…", "No plants to show here yet.")}</div>`,
    },
    "collection-grid": {
      label: "Collection grid", category: "Shop", icon: "layers",
      defaults: { heading: "Shop our *collections*", limit: 6 },
      fields: [F.text("heading", "Heading"), F.number("limit", "How many", 1, 24)],
      render: (p, ctx) => `${heading(ctx, p)}<div class="cms-collections">${(ctx.collectionList || []).slice(0, Number(p.limit) || 6).map((c) => `<a class="cms-collection" href="shop.html?collection=${encodeURIComponent(c.slug)}#shop">${safeImage(c.banner) ? `<img src="${esc(c.banner)}" alt="" loading="lazy">` : '<span class="cms-img-empty"></span>'}<span class="cms-collection-name">${esc(c.name)}</span>${c.description ? `<span class="cms-collection-text">${esc(String(c.description).slice(0, 120))}</span>` : ""}</a>`).join("") || `<p class="cms-empty">${ctx.productsLoaded === false ? "Loading collections…" : "Create collections in Admin → Collections."}</p>`}</div>`,
    },
    "blog-grid": {
      label: "Blog posts", category: "Content", icon: "file",
      defaults: { heading: "From the *journal*", limit: 3, buttonLabel: "Read the journal", buttonLink: "journal.html", buttonStyle: "outline" },
      fields: [F.text("heading", "Heading"), F.number("limit", "How many", 1, 12), ...buttonFields()],
      render: (p, ctx) => `${heading(ctx, p)}<div class="cms-posts">${(ctx.posts || []).slice(0, Number(p.limit) || 3).map((x) => `<a class="cms-post" href="journal.html?post=${encodeURIComponent(x.slug)}">${safeImage(x.image) ? `<img src="${esc(safeImage(x.image))}" alt="" loading="lazy">` : ""}${x.meta_line ? `<span class="eyebrow">${esc(x.meta_line)}</span>` : ""}<span class="cms-post-title">${esc(x.title)}</span>${x.excerpt ? `<span class="cms-post-text">${esc(String(x.excerpt).slice(0, 160))}</span>` : ""}</a>`).join("") || `<p class="cms-empty">${ctx.productsLoaded === false ? "Loading posts…" : "Publish guides in Admin → Blog & Content."}</p>`}</div>${p.buttonLabel ? `<div class="cms-button-row">${button(ctx, p)}</div>` : ""}`,
    },
    "contact-form": {
      label: "Contact form", category: "Marketing", icon: "mail",
      defaults: { heading: "Write to *us*", text: "We usually reply within a day.", buttonLabel: "Send message" },
      fields: [F.text("heading", "Heading"), F.area("text", "Text"), F.text("buttonLabel", "Button text")],
      // Sent through the shop's existing contact function (same as the homepage form).
      render: (p, ctx) => `<div class="cms-contact">${heading(ctx, p)}${p.text ? `<p${ed(ctx, "text")}>${rich(p.text)}</p>` : ""}<form class="cms-contact-form" data-cms-contact novalidate><label>Your name<input name="name" required maxlength="80" autocomplete="name"></label><label>Phone or email<input name="contact" required maxlength="120" autocomplete="email"></label><label>Message<textarea name="message" required maxlength="2000" rows="4"></textarea></label><button class="button button-dark" type="submit"${ed(ctx, "buttonLabel")}>${esc(p.buttonLabel || "Send message")}</button><p class="cms-form-status" role="status" aria-live="polite"></p></form></div>`,
    },
    testimonials: {
      label: "Testimonials", category: "Marketing", icon: "chat",
      defaults: { heading: "Happy homes, *happy plants*", from: "typed", limit: 6, items: [{ quote: "My monstera arrived healthy and beautifully packed.", name: "A happy customer", place: "" }] },
      fields: [F.text("heading", "Heading"), F.select("from", "Quotes from", [["typed", "Typed here"], ["reviews", "Approved customer reviews"]]), F.number("limit", "How many reviews", 1, 24), F.list("items", "Testimonials", [F.area("quote", "Quote"), F.text("name", "Name"), F.text("place", "City")], "Testimonial")],
      render: (p, ctx) => {
        const fromReviews = p.from === "reviews";
        const items = fromReviews ? (ctx.reviews || []).slice(0, Number(p.limit) || 6).map((r) => ({ quote: r.body, name: r.author_name, place: r.city, rating: r.rating })) : (p.items || []);
        const quotes = items.map((it, i) => `<figure class="cms-quote">${it.rating ? `<span class="cms-stars" aria-label="${it.rating} out of 5">${"★".repeat(it.rating)}${"☆".repeat(5 - it.rating)}</span>` : ""}<blockquote${fromReviews ? "" : ed(ctx, `items.${i}.quote`)}>“${esc(it.quote)}”</blockquote><figcaption><strong${fromReviews ? "" : ed(ctx, `items.${i}.name`)}>${esc(it.name)}</strong>${it.place ? ` · <span${fromReviews ? "" : ed(ctx, `items.${i}.place`)}>${esc(it.place)}</span>` : ""}</figcaption></figure>`).join("");
        return `${heading(ctx, p)}<div class="cms-quotes">${quotes || `<p class="cms-empty">${fromReviews ? "Approved reviews appear here." : "Add a testimonial."}</p>`}</div>`;
      },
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
    newsletter: {
      label: "Newsletter", category: "Marketing", icon: "mail",
      defaults: { heading: "Plant tips in your *inbox*", text: "One short email a month: care tips, new arrivals and offers.", buttonLabel: "Subscribe", consent: "I agree to receive emails from Disom Baha and can unsubscribe at any time.", success: "Thank you! You're subscribed." },
      fields: [F.area("heading", "Heading"), F.area("text", "Text"), F.text("buttonLabel", "Button text"), F.area("consent", "Consent line (visitors must tick it)", { rows: 2 }), F.text("success", "Thank-you message")],
      // Sign-ups are stored with subscribe_newsletter() (email, consent time, page).
      render: (p, ctx) => `<div class="cms-newsletter"><div class="cms-newsletter-copy">${heading(ctx, p)}${p.text ? `<p${ed(ctx, "text")}>${rich(p.text)}</p>` : ""}</div><form class="cms-newsletter-form" data-cms-newsletter data-success="${esc(p.success || "Thank you!")}" novalidate><label class="cms-newsletter-email"><span class="sr-only">Email address</span><input type="email" name="email" required maxlength="200" autocomplete="email" placeholder="you@example.com"></label><button class="button button-dark" type="submit"${ed(ctx, "buttonLabel")}>${esc(p.buttonLabel || "Subscribe")}</button><label class="cms-consent"><input type="checkbox" name="consent" required> <span${ed(ctx, "consent")}>${esc(p.consent)}</span></label><p class="cms-form-status" role="status" aria-live="polite"></p></form></div>`,
    },
    "promo-banner": {
      label: "Promotional banner", category: "Marketing", icon: "tag",
      defaults: { badge: "Limited offer", heading: "Gift a plant this *season*", text: "Free care guide with every gift order.", image: "", imageAlt: "", tone: "primary", startDate: "", endDate: "", buttonLabel: "Shop gifts", buttonLink: "index.html?tag=gift#shop", buttonStyle: "solid" },
      fields: [F.text("badge", "Badge"), F.area("heading", "Heading"), F.area("text", "Text"), F.image("image", "Image (optional)"), F.text("imageAlt", "Image description"), F.select("tone", "Colours", [["primary", "Deep green"], ["accent", "Accent"], ["light", "Light"]]), F.text("startDate", "Show from (YYYY-MM-DD, optional)"), F.text("endDate", "Show until (YYYY-MM-DD, optional)"), ...buttonFields()],
      check: (p) => (p.startDate && !/^\d{4}-\d{2}-\d{2}$/.test(p.startDate)) || (p.endDate && !/^\d{4}-\d{2}-\d{2}$/.test(p.endDate)) ? "dates must look like 2026-12-24" : null,
      render: (p, ctx) => {
        const today = new Date().toISOString().slice(0, 10);
        const outside = (p.startDate && today < p.startDate) || (p.endDate && today > p.endDate);
        if (outside && !ctx.editable) return "";
        const tone = ["primary", "accent", "light"].includes(p.tone) ? p.tone : "primary";
        return `<div class="cms-promo cms-promo-${tone}">${outside ? '<span class="cms-promo-note">Not showing today (outside its dates)</span>' : ""}<div class="cms-promo-copy">${p.badge ? `<span class="cms-badge"${ed(ctx, "badge")}>${esc(p.badge)}</span>` : ""}<h2${ed(ctx, "heading")}>${rich(p.heading)}</h2>${p.text ? `<p${ed(ctx, "text")}>${rich(p.text)}</p>` : ""}${button(ctx, p)}</div>${safeImage(p.image) || ctx.editable ? `<div class="cms-promo-media">${img(ctx, p.image, p.imageAlt, "image")}</div>` : ""}</div>`;
      },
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
    // Containers: their children are other blocks, laid out side by side.
    columns: {
      label: "Columns", category: "Layout", icon: "builder", container: true,
      defaults: { columns: "2", ratio: "equal", gap: "md", valign: "top", stack: "mobile" },
      fields: [F.select("columns", "Columns", [["2", "2"], ["3", "3"], ["4", "4"]]), F.select("ratio", "Widths (2 columns)", [["equal", "Equal"], ["wide-left", "Wider left (2:1)"], ["wide-right", "Wider right (1:2)"]]), F.select("gap", "Space between", [["sm", "Small"], ["md", "Medium"], ["lg", "Large"]]), F.select("valign", "Vertical alignment", [["top", "Top"], ["center", "Middle"], ["bottom", "Bottom"]]), F.select("stack", "Stack into one column on", [["mobile", "Phones"], ["tablet", "Tablets and phones"], ["never", "Never"]])],
      starter: () => [createNode("heading"), createNode("text")],
      render: (p, ctx, kids) => layoutHtml(p, ctx, kids, "cols"),
    },
    grid: {
      label: "Grid", category: "Layout", icon: "layers", container: true,
      defaults: { columns: "3", gap: "md", valign: "top", stack: "mobile" },
      fields: [F.select("columns", "Columns", [["2", "2"], ["3", "3"], ["4", "4"], ["5", "5"], ["6", "6"]]), F.select("gap", "Space between", [["sm", "Small"], ["md", "Medium"], ["lg", "Large"]]), F.select("valign", "Vertical alignment", [["top", "Top"], ["center", "Middle"], ["bottom", "Bottom"]]), F.select("stack", "Two columns on phones", [["mobile", "Yes"], ["never", "Keep all columns"]])],
      starter: () => [createNode("image"), createNode("image"), createNode("image")],
      render: (p, ctx, kids) => layoutHtml(p, ctx, kids, "grid"),
    },
  };

  // Overlay nodes: an element or section that already exists in a hand-written
  // storefront page (props.target), edited in the Visual Editor. They never draw
  // anything themselves; shared/site-overlay.js applies their styles, and their
  // values reach the page through site_settings when published.
  const bind = (label, icon, fields, exclude) => ({ label, category: "Page element", icon, bind: true, defaults: { target: "", value: "" }, fields, styleExclude: exclude, render: () => "" });
  Object.assign(COMPONENTS, {
    "bind-text": bind("Text", "pen", [F.area("value", "Text", { rows: 4, hint: "*word* = green italic accent. A new line is a line break. Empty = hidden." })], ["minHeight", "width"]),
    "bind-image": bind("Photo", "image", [F.image("value", "Photo")], ["ink", "inkColor", "font", "weight", "scale", "align", "bg", "bgColor", "padTop", "padBottom", "padX"]),
    "bind-link": bind("Button link", "link", [F.link("value", "Where the button goes")], ["minHeight", "width"]),
    "bind-section": bind("Section", "layers", [], ["scale"]),
  });
  const BIND_TYPE = { c: "bind-text", src: "bind-image", bg: "bind-image", href: "bind-link", section: "bind-section" };
  const bindType = (target) => BIND_TYPE[String(target || "").split(":")[0]] || null;

  // Fields that arrange a section (rather than say something) go on the inspector's Layout tab.
  const LAYOUT_KEYS = ["layout", "side", "columns", "ratio", "gap", "valign", "stack", "perView", "size", "line", "level", "tone"];
  Object.values(COMPONENTS).forEach((def) => def.fields.forEach((f) => { if (!f.tab) f.tab = LAYOUT_KEYS.includes(f.key) ? "layout" : "content"; }));
  const ANCHOR_RE = /^[a-z][a-z0-9-]{0,39}$/;

  function layoutHtml(p, ctx, kids, kind) {
    const cols = Math.max(2, Math.min(6, Number(p.columns) || 2));
    const cls = [`cms-layout`, `cms-layout-${kind}`, `cms-c${cols}`, `cms-gap-${["sm", "md", "lg"].includes(p.gap) ? p.gap : "md"}`, `cms-v-${["top", "center", "bottom"].includes(p.valign) ? p.valign : "top"}`, `cms-stack-${["mobile", "tablet", "never"].includes(p.stack) ? p.stack : "mobile"}`];
    if (kind === "cols" && cols === 2 && ["wide-left", "wide-right"].includes(p.ratio)) cls.push(`cms-r-${p.ratio}`);
    return `<div class="${cls.join(" ")}">${kids || (ctx.editable ? '<p class="cms-empty cms-drop-here">Drop blocks here</p>' : "")}</div>`;
  }

  // ─── Style: per device, picked from fixed lists that map to the tokens ───
  const PAD = { none: "0", sm: "24px", md: "48px", lg: "80px", xl: "120px" };
  const BG = { none: "transparent", bg: "var(--color-bg)", surface: "var(--color-surface)", "surface-alt": "var(--color-surface-alt)", "surface-warm": "var(--color-surface-warm)", "sage-light": "var(--color-sage-light)", primary: "var(--color-primary)", accent: "var(--color-accent)" };
  const INK = { text: "var(--color-text)", "on-primary": "var(--color-on-primary)", primary: "var(--color-primary)", accent: "var(--color-accent)", muted: "var(--color-text-muted)" };
  const WIDTH = { narrow: "760px", normal: "1120px", wide: "1320px", full: "none" };
  const SCALE = { sm: ".85", md: "1", lg: "1.15", xl: "1.3" };
  const RADIUS = { none: "0", sm: "8px", md: "16px", lg: "28px" };
  const MARGIN = { none: "0", sm: "16px", md: "32px", lg: "64px" };
  const PADX = { none: "0", sm: "16px", md: "32px", lg: "64px" };
  const MINH = { none: "0", sm: "240px", md: "400px", lg: "600px", screen: "100vh" };
  const FONT = { serif: "var(--serif)", sans: "var(--sans)" };
  const WEIGHT = { normal: "400", medium: "500", bold: "700" };
  const BORDER = { none: "0", thin: "1px solid var(--color-border)", strong: "2px solid var(--color-primary)" };
  const SHADOW = { none: "none", soft: "0 10px 30px color-mix(in srgb, var(--color-text) 12%, transparent)" };
  const STYLE_FIELDS = [
    { key: "padTop", label: "Space above (inside)", options: Object.keys(PAD), group: "spacing" },
    { key: "padBottom", label: "Space below (inside)", options: Object.keys(PAD), group: "spacing" },
    { key: "padX", label: "Space at the sides", options: Object.keys(PADX), group: "spacing" },
    { key: "marginTop", label: "Gap above (outside)", options: Object.keys(MARGIN), group: "spacing" },
    { key: "marginBottom", label: "Gap below (outside)", options: Object.keys(MARGIN), group: "spacing" },
    { key: "bg", label: "Background", options: [...Object.keys(BG), "custom"], group: "colour" },
    { key: "bgColor", label: "Custom background", type: "color", group: "colour", when: (s) => s.bg === "custom", fallback: "#e9eadf" },
    { key: "ink", label: "Text colour", options: ["auto", ...Object.keys(INK), "custom"], group: "colour" },
    { key: "inkColor", label: "Custom text colour", type: "color", group: "colour", when: (s) => s.ink === "custom", fallback: "#243b31" },
    { key: "font", label: "Heading font", options: Object.keys(FONT), group: "type" },
    { key: "weight", label: "Heading weight", options: Object.keys(WEIGHT), group: "type" },
    { key: "scale", label: "Text size", options: Object.keys(SCALE), group: "type" },
    { key: "align", label: "Alignment", options: ["left", "center", "right"], group: "type" },
    { key: "width", label: "Content width", options: Object.keys(WIDTH), group: "size" },
    { key: "minHeight", label: "Minimum height", options: Object.keys(MINH), group: "size" },
    { key: "radius", label: "Rounded corners", options: Object.keys(RADIUS), group: "size" },
    { key: "border", label: "Border", options: Object.keys(BORDER), group: "size" },
    { key: "shadow", label: "Shadow", options: Object.keys(SHADOW), group: "size" },
    { key: "hide", label: "Hide on this device", type: "toggle", group: "visibility" },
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
    if (s.ink === "custom" && /^#[0-9a-fA-F]{3,8}$/.test(s.inkColor || "")) d.push(`--cms-ink:${s.inkColor};color:${s.inkColor}`);
    else if (ink) d.push(`--cms-ink:${INK[ink]};color:${INK[ink]}`);
    if (s.padX in PADX) d.push(`padding-left:${PADX[s.padX]};padding-right:${PADX[s.padX]}`);
    if (s.marginTop in MARGIN) d.push(`margin-top:${MARGIN[s.marginTop]}`);
    if (s.marginBottom in MARGIN) d.push(`margin-bottom:${MARGIN[s.marginBottom]}`);
    if (s.font in FONT) d.push(`--cms-font:${FONT[s.font]}`);
    if (s.weight in WEIGHT) d.push(`--cms-weight:${WEIGHT[s.weight]}`);
    if (s.minHeight in MINH) d.push(`min-height:${MINH[s.minHeight]}`);
    if (s.border in BORDER) d.push(`border:${BORDER[s.border]}`);
    if (s.shadow in SHADOW) d.push(`box-shadow:${SHADOW[s.shadow]}`);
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
    const all = [];
    const collect = (list) => (list || []).forEach((n) => { all.push(n); collect(n.children); });
    collect(doc.sections);
    all.forEach((node) => {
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
    const kids = def.container ? (node.children || []).map((child) => renderNode(child, { ...ctx, nested: true })).join("") : "";
    const tag = ctx.nested ? "div" : "section";
    const anchor = ANCHOR_RE.test(String(node.props?.anchorId || "")) ? ` id="${node.props.anchorId}"` : "";
    return `<${tag}${anchor} class="cms-node cms-${esc(node.type)}${ctx.nested ? " cms-child" : ""}${def.container ? " cms-container" : ""}${node.hidden ? " is-hidden-node" : ""}" data-node="${id}"><div class="cms-inner">${def.render(props, ctx, kids)}</div></${tag}>`;
  }

  const renderPage = (doc, ctx = {}) => (doc.sections || []).map((n) => renderNode(n, ctx)).join("");

  // Product grids that show a collection need its product ids first.
  const flat = (doc) => { const out = []; const go = (l) => (l || []).forEach((n) => { out.push(n); go(n.children); }); go(doc.sections); return out; };
  const PRODUCT_TYPES = ["product-grid", "product-slider", "featured-products"];
  const collectionsUsed = (doc) => [...new Set(flat(doc).filter((n) => PRODUCT_TYPES.includes(n.type) && n.props?.source === "collection" && n.props?.value).map((n) => n.props.value))];
  // Which shop data a page needs, so page.html loads only that.
  const needs = (doc) => {
    const types = new Set(flat(doc).map((n) => n.type));
    return {
      products: PRODUCT_TYPES.some((t) => types.has(t)),
      categories: types.has("category-grid"),
      collections: types.has("collection-grid"),
      posts: types.has("blog-grid"),
      reviews: flat(doc).some((n) => n.type === "testimonials" && n.props?.from === "reviews"),
    };
  };

  let uid = 0;
  const newId = (type) => `${type.replace(/[^a-z0-9]/g, "").slice(0, 10)}-${Date.now().toString(36)}${(uid++).toString(36)}`.slice(0, 40);
  function createNode(type, { nested = false } = {}) {
    const def = COMPONENTS[type];
    const node = { type, id: newId(type), v: 1, props: JSON.parse(JSON.stringify(def.defaults)) };
    if (!nested) node.style = { desktop: { padTop: "md", padBottom: "md" } };
    if (def.container) node.children = def.starter ? def.starter().map((c) => { delete c.style; return c; }) : [];
    return node;
  }
  // Blocks that can go inside Columns and Grid.
  const CHILD_TYPES = ["heading", "text", "image", "button", "video", "spacer", "features", "faq", "cta", "contact-form", "newsletter"];

  window.DisomCMS = { sanitizeWpHtml, bindType, ANCHOR_RE, COMPONENTS, STYLE_FIELDS, DEVICES, CHILD_TYPES, esc, rich, safeLink, safeImage, renderNode, renderPage, pageCss, collectionsUsed, needs, flat, createNode, newId };
})();
