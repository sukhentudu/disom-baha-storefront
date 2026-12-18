// Menu families (step 3 of the menu cleanup). The full menu shows one link
// per family of related screens; a tab strip at the top of the screen reaches
// the others. Every screen keeps its own address and menu link (hidden with
// .fam-member, because the breadcrumb, admin search, badges and staff roles
// read those links). Simple mode shows no tabs.
(() => {
  const FAMILIES = [
    { key: "catalogue", label: "Categories & Collections", members: ["categories", "collections"] },
    { key: "stock", label: "Stock", members: ["inventory", "adjustments", "variants"] },
    { key: "customers", label: "All Customers", members: ["customers", "customer-groups", "customer-activity"] },
    { key: "inbox", label: "Inbox", members: ["inquiries", "messages", "chat"] },
    { key: "discounts", label: "Discounts & Coupons", members: ["coupons", "gift-cards", "referrals"] },
    { key: "email", label: "Email & Campaigns", members: ["campaigns", "email-marketing", "newsletter"] },
    { key: "homepage", label: "Homepage", members: ["home-sections", "slider", "featured"] },
    { key: "publishing", label: "Publishing", members: ["publishing-status", "drafts", "scheduled-publishing", "rollback", "home-history"] },
    { key: "blog", label: "Blog Posts", members: ["content", "blog-categories", "plant-care-guides"] },
    { key: "seo", label: "SEO", members: ["seo", "meta-titles", "sitemap", "redirects", "structured-data", "search-console"] },
    { key: "reports", label: "Sales Reports", members: ["sales-analytics", "revenue-reports", "product-performance", "customer-analytics", "conversion-reports", "inventory-reports"] },
    { key: "settings", label: "General Settings", members: ["general-settings", "store-info", "notifications"] },
    { key: "users", label: "Users & Security", members: ["team", "security", "login-history"] },
    { key: "integrations", label: "Integrations", members: ["payment-gateways", "webhooks", "third-party-apps", "api"] }
  ];
  const menu = $(".sidebar-nav:not(.simple-nav)");
  const memberLink = (name) => $(`a[data-nav="${name}"]`, menu);
  const labelOf = (name) => $(".nav-label", memberLink(name))?.textContent.trim() || name;
  const familyOf = (name) => FAMILIES.find((f) => f.members.includes(name)) || null;
  let current = "dashboard";
  // Staff roles (staff-roles.js): null for owners, else the screens allowed.
  let allowedList = null;
  const allowed = (m) => !allowedList || allowedList.includes(m) || allowedList.includes(VIEW_ALIASES[m]?.section);

  FAMILIES.forEach((fam) => {
    const links = fam.members.map(memberLink).filter(Boolean);
    if (!links.length) return;
    links[0].insertAdjacentHTML("beforebegin", `<a href="#${fam.members[0]}" class="fam-link" data-family="${fam.key}"><span class="nav-label">${esc(fam.label)}</span> <span class="fam-badge" hidden></span></a>`);
    links.forEach((link) => link.classList.add("fam-member"));
  });

  const tabs = document.createElement("nav");
  tabs.className = "screen-tabs";
  tabs.id = "screen-tabs";
  tabs.setAttribute("aria-label", "Related screens");
  tabs.hidden = true;
  $("#content > .topbar").after(tabs);

  function sync(name) {
    current = name;
    // An old alias address with no menu link of its own (#support-tickets →
    // inquiries) belongs to its screen's family. The address itself wins
    // first: General Settings is an alias of Blog Posts' screen.
    const key = familyOf(name) ? name : (!memberLink(name) && VIEW_ALIASES[name]?.section) || name;
    const fam = familyOf(key);
    $$(".fam-link", menu).forEach((a) => a.classList.toggle("is-active", a.dataset.family === fam?.key));
    if (!fam) { tabs.hidden = true; tabs.innerHTML = ""; return; }
    tabs.innerHTML = fam.members.map((m) => `<a href="#${m}" data-tab="${m}"${m === key ? ' aria-current="page"' : ""}${allowed(m) ? "" : " hidden"}><span>${esc(labelOf(m))}</span> <span class="fam-badge" hidden></span></a>`).join("");
    tabs.hidden = false;
    paintBadges();
  }

  // Badges: a family link shows the total of its members' badges, each tab its
  // own. They follow the member links' .nav-badge (set by refreshBadges and
  // others), so the group badge, which sums .nav-badge, counts nothing twice.
  const badgeOf = (name) => memberLink(name)?.querySelector(".nav-badge") || null;
  const countOf = (name) => { const b = badgeOf(name); return b && !b.hidden ? Number(b.textContent) || 0 : 0; };
  const show = (node, n) => { if (!node) return; node.textContent = n || ""; node.hidden = !n; };
  function paintBadges() {
    FAMILIES.forEach((fam) => show($(`.fam-link[data-family="${fam.key}"] .fam-badge`, menu), fam.members.reduce((sum, m) => sum + countOf(m), 0)));
    $$("a[data-tab]", tabs).forEach((tab) => show($(".fam-badge", tab), countOf(tab.dataset.tab)));
  }
  const watch = new MutationObserver(paintBadges);
  FAMILIES.flatMap((f) => f.members).forEach((m) => { const b = badgeOf(m); if (b) watch.observe(b, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["hidden"] }); });

  const shell = window.updateShell;
  window.updateShell = (name) => { shell(name); sync(name); };
  // Simple ↔ All tools: the CSS hides the strip in Simple mode; keep it current.
  document.addEventListener("click", (event) => { if (event.target.closest("[data-mode]")) setTimeout(() => sync(current), 0); });

  // A family link shows when its role may open any member, and opens the
  // first one it may; tabs it may not open are hidden (in sync).
  function applyRole(list) {
    allowedList = list;
    FAMILIES.forEach((fam) => {
      const link = $(`.fam-link[data-family="${fam.key}"]`, menu);
      const first = fam.members.find(allowed);
      if (!link) return;
      link.hidden = !first;
      if (first) link.setAttribute("href", `#${first}`);
    });
    sync(current);
  }

  window.menuFamilies = { FAMILIES, familyOf, sync, applyRole };
})();
