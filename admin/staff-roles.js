// Staff roles in the admin. Owners (admin_users) see everything. Packers and
// Support see only their screens; the database rules enforce the same limits
// (supabase/upgrade-2026-12-staff-roles.sql), this file only tidies the menu.
(() => {
  const SCREENS = {
    packer: ["orders", "inventory", "security"],
    support: ["messages", "chat", "reviews", "orders", "security"]
  };
  const allowed = (role) => (role && role !== "owner" ? SCREENS[role] : null);

  function apply(role) {
    document.body.classList.remove("role-packer", "role-support");
    const list = allowed(role);
    if (!list) { window.menuFamilies?.applyRole(null); return; }
    document.body.classList.add(`role-${role}`);
    const ok = (name) => list.includes(name) || list.includes(VIEW_ALIASES[name]?.section) || (name.startsWith("orders-") && list.includes("orders"));
    $$(".sidebar-nav a[href^='#'], .sidebar-nav [data-nav]").forEach((link) => {
      const name = link.dataset.nav || link.getAttribute("href").slice(1);
      link.hidden = !ok(name);
    });
    // Family links (menu-families.js) show if any of their screens is allowed.
    window.menuFamilies?.applyRole(list);
    $$(".sidebar-nav details.nav-grp").forEach((grp) => { grp.hidden = !$$("a", grp).some((a) => !a.hidden); });
  }

  async function loadStaff() {
    const rows = await run(db.from("staff_users").select("*").order("created_at"));
    $("#staff-list").innerHTML = rows.length ? `<div class="mini-list">${rows.map((r) => `<div class="mini-row"><span class="grow"><strong>${esc(r.email)}</strong><span class="cell-sub">${r.role === "packer" ? "Packer" : "Support"} · added ${dateOnly(r.created_at)}</span></span><button class="btn btn-small btn-danger" type="button" data-remove-staff="${esc(r.user_id)}">Remove</button></div>`).join("")}</div>` : '<p class="muted">No staff yet.</p>';
  }

  $("#staff-add")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    withBusy($("button", form), async () => {
      await run(db.rpc("add_staff_by_email", { p_email: form.email.value.trim(), p_role: form.role.value }));
      form.reset();
      toast("Staff added. They sign in at this same address.");
      await loadStaff();
    });
  });
  $("#staff-list")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-staff]");
    if (!button || !window.confirm("Remove this person's access?")) return;
    withBusy(button, async () => {
      await run(db.from("staff_users").delete().eq("user_id", button.dataset.removeStaff));
      toast("Access removed");
      await loadStaff();
    });
  });

  const original = sections.team;
  sections.team = async (...args) => { const r = await original(...args); await loadStaff().catch((e) => toast(e.message, true)); return r; };
  window.staffRoles = { apply, allowed };
})();
