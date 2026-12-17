// A stand-in for the Supabase browser library, used only by the browser tests
// in this folder. It imitates sign-in, two-step login (MFA) and is_admin()
// with the same rules as the real project, and answers every table query with
// an empty list. It never talks to the real Supabase project.
(() => {
  const ADMIN = { id: "11111111-1111-1111-1111-111111111111", email: "admin@example.com", last_sign_in_at: "2026-11-29T10:00:00Z", created_at: "2026-11-27T10:00:00Z" };
  const state = window.__fakeSupabase = {
    session: null,
    factors: [], // {id, factor_type, status}
    listeners: [],
    calls: [],
    password: "correct horse battery",
    code: "123456",
  };
  const emit = (event) => setTimeout(() => state.listeners.forEach((cb) => cb(event, state.session)), 0);
  const verified = () => state.factors.filter((f) => f.status === "verified");
  const ok = (data) => Promise.resolve({ data, error: null });
  const fail = (message) => Promise.resolve({ data: null, error: { message } });

  // A tiny in-memory database: enough of the Supabase query builder for the
  // admin screens (select/insert/update/delete/upsert, eq/in/neq/ilike filters,
  // order, limit, single, count). Tests can seed window.__fakeSupabase.tables.
  state.tables = state.tables || {};
  state.writes = [];
  let seq = 0;
  function query(table) {
    const q = { table, mode: "select", filters: [], order: [], limit: null, values: null, head: false, returning: false, single: false };
    const rowsOf = () => (state.tables[table] = state.tables[table] || []);
    const run = () => {
      const all = rowsOf();
      const match = (r) => q.filters.every((f) => f(r));
      let data;
      if (q.mode === "insert" || q.mode === "upsert") {
        const defaults = table === "cms_pages" ? { kind: "page", status: "draft", revision: 0, updated_at: new Date().toISOString() } : {};
        const list = (Array.isArray(q.values) ? q.values : [q.values]).map((v) => ({ id: v.id ?? `fake-${++seq}`, created_at: new Date().toISOString(), ...defaults, ...v }));
        list.forEach((row) => {
          const i = q.mode === "upsert" ? all.findIndex((r) => r.id === row.id) : -1;
          if (i >= 0) { if (!q.ignoreDuplicates) all[i] = { ...all[i], ...row }; } else all.push(row);
        });
        state.writes.push({ table, op: q.mode, rows: list });
        data = list;
      } else if (q.mode === "update") {
        data = all.filter(match);
        data.forEach((r) => {
          // Like the database trigger: saving a page's draft counts its revision up.
          const counts = table === "cms_pages" && ["draft", "title", "slug"].some((k) => k in q.values && JSON.stringify(q.values[k]) !== JSON.stringify(r[k]));
          Object.assign(r, q.values);
          if (counts) r.revision = (r.revision || 0) + 1;
        });
        data = data.map((r) => ({ ...r }));
        state.writes.push({ table, op: "update", values: q.values, count: data.length });
      } else if (q.mode === "delete") {
        data = all.filter(match);
        state.tables[table] = all.filter((r) => !match(r));
        state.writes.push({ table, op: "delete", count: data.length });
      } else {
        data = all.filter(match).map((r) => ({ ...r }));
        q.order.forEach(([col, asc]) => data.sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (asc ? 1 : -1)));
      }
      // Like PostgREST, count is every matching row, before limit / range.
      const count = data ? data.length : 0;
      if (q.mode === "select" && q.range) data = data.slice(q.range[0], q.range[1] + 1);
      if (q.mode === "select" && q.limit != null) data = data.slice(0, q.limit);
      if (q.head) data = null;
      if (q.single) data = data && data.length ? data[0] : null;
      if (q.mode !== "select" && !q.returning && !q.single) data = null;
      return { data, error: null, count };
    };
    const builder = new Proxy({}, {
      get(_, prop) {
        switch (prop) {
          case "then": return (resolve, reject) => Promise.resolve(run()).then(resolve, reject);
          case "select": return (cols, opts) => { if (q.mode === "select") q.head = Boolean(opts?.head); else q.returning = true; return builder; };
          case "insert": return (v) => { q.mode = "insert"; q.values = v; return builder; };
          case "upsert": return (v, o) => { q.mode = "upsert"; q.values = v; q.ignoreDuplicates = Boolean(o?.ignoreDuplicates); return builder; };
          case "update": return (v) => { q.mode = "update"; q.values = v; return builder; };
          case "delete": return () => { q.mode = "delete"; return builder; };
          case "eq": return (c, v) => { q.filters.push((r) => r[c] === v); return builder; };
          case "neq": return (c, v) => { q.filters.push((r) => r[c] !== v); return builder; };
          case "gte": return (c, v) => { q.filters.push((r) => r[c] == null || String(r[c]) >= String(v)); return builder; };
          case "gt": return (c, v) => { q.filters.push((r) => r[c] != null && String(r[c]) > String(v)); return builder; };
          case "in": return (c, v) => { q.filters.push((r) => v.includes(r[c])); return builder; };
          case "ilike": return (c, v) => { const re = new RegExp(`^${String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`, "i"); q.filters.push((r) => re.test(String(r[c] ?? ""))); return builder; };
          case "order": return (c, o) => { q.order.push([c, o?.ascending !== false]); return builder; };
          case "limit": return (n) => { q.limit = n; return builder; };
          case "range": return (from, to) => { q.range = [from, to]; return builder; };
          // "or" with plain col.ilike.x / col.eq.x parts; nested and(...) is not modelled (matches everything);
          // any other operator throws, so a test can't pass on a filter that does nothing.
          case "or": return (text) => {
            if (/\band\(/.test(text)) return builder;
            const like = (v) => new RegExp(`^${String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`, "i");
            // Split on commas like PostgREST (the admin strips commas from search text).
            const parts = text.split(",").map((p) => { const [col, op, ...rest] = p.split("."); return { col, op, val: rest.join(".") }; });
            const bad = parts.find(({ op }) => op !== "ilike" && op !== "eq");
            if (bad) throw new Error(`fake-supabase: "or" does not model "${bad.col}.${bad.op}" (only ilike and eq)`);
            q.filters.push((r) => parts.some(({ col, op, val }) => (op === "ilike" ? like(val).test(String(r[col] ?? "")) : String(r[col]) === val)));
            return builder;
          };
          case "single": case "maybeSingle": return () => { q.single = true; return builder; };
          default: return () => builder; // filters the fake does not model (or, not, …) match everything
        }
      },
    });
    return builder;
  }

  const auth = {
    getSession: () => ok({ session: state.session }),
    getUser: () => ok({ user: state.session?.user || null }),
    onAuthStateChange(cb) {
      state.listeners.push(cb);
      setTimeout(() => cb("INITIAL_SESSION", state.session), 0);
      return { data: { subscription: { unsubscribe() {} } } };
    },
    signInWithPassword({ email, password }) {
      state.calls.push("signInWithPassword");
      if (email !== ADMIN.email || password !== state.password) return fail("Invalid login credentials");
      state.session = { user: ADMIN, aal: "aal1" };
      emit("SIGNED_IN");
      return ok({ session: state.session });
    },
    signOut(options) {
      state.calls.push(`signOut:${options?.scope || "local"}`);
      state.session = null;
      emit("SIGNED_OUT");
      return Promise.resolve({ error: null });
    },
    refreshSession: () => ok({ session: state.session }),
    updateUser(changes) {
      // Like Supabase: `data` is merged into user_metadata and the user is returned.
      if (changes?.data) ADMIN.user_metadata = { ...(ADMIN.user_metadata || {}), ...changes.data };
      return ok({ user: ADMIN });
    },
    resetPasswordForEmail: () => ok({}),
    mfa: {
      getAuthenticatorAssuranceLevel() {
        const current = state.session ? state.session.aal : null;
        return ok({ currentLevel: current, nextLevel: verified().length ? "aal2" : current });
      },
      listFactors: () => ok({ all: [...state.factors], totp: verified(), phone: [] }),
      enroll({ factorType }) {
        state.calls.push("enroll");
        const factor = { id: `factor-${state.factors.length + 1}`, factor_type: factorType, status: "unverified" };
        state.factors.push(factor);
        return ok({ id: factor.id, type: "totp", totp: { qr_code: "data:image/svg+xml;utf-8,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'><rect width='10' height='10'/></svg>", secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/x" } });
      },
      challengeAndVerify({ factorId, code }) {
        state.calls.push("challengeAndVerify");
        const factor = state.factors.find((f) => f.id === factorId);
        if (!factor || code !== state.code) return fail("Invalid TOTP code entered");
        factor.status = "verified";
        state.session = { ...state.session, aal: "aal2" };
        emit("MFA_CHALLENGE_VERIFIED");
        return ok({});
      },
      unenroll({ factorId }) {
        state.calls.push("unenroll");
        const factor = state.factors.find((f) => f.id === factorId);
        if (factor?.status === "verified" && state.session?.aal !== "aal2") return fail("AAL2 required to unenroll verified factor");
        state.factors = state.factors.filter((f) => f.id !== factorId);
        return ok({ id: factorId });
      },
    },
  };

  window.supabase = {
    createClient: () => ({
      auth,
      from: (table) => query(table),
      // Same rule as public.is_admin(): listed admin, and the code entered if two-step login is on.
      rpc(name, args = {}) {
        // A test can stand in for any database function: __fakeSupabase.rpcs[name](args) → { data, error }.
        if (state.rpcs?.[name]) { const r = state.rpcs[name](args); return Promise.resolve(r); }
        if (name === "is_admin") {
          const user = state.session?.user;
          return ok(Boolean(user && user.id === ADMIN.id && (state.session.aal === "aal2" || verified().length === 0)));
        }
        // The CMS publishing functions, reduced to what the builder relies on.
        const tables = state.tables;
        const page = (tables.cms_pages || []).find((p) => p.id === args.p_id);
        if (name === "cms_publish_page" && page) {
          tables.cms_versions = tables.cms_versions || [];
          const version = tables.cms_versions.filter((v) => v.entity_id === page.id).length + 1;
          tables.cms_versions.push({ id: `v-${page.id}-${version}`, entity: "page", entity_id: page.id, version, doc: JSON.parse(JSON.stringify(page.draft)), note: args.p_note || "", created_by: ADMIN.email, created_at: new Date().toISOString() });
          const old = page.published;
          Object.assign(page, { published: JSON.parse(JSON.stringify(page.draft)), status: "published", published_version: version });
          // Like the database trigger: an overlay's values go to site_settings.
          if (page.kind === "overlay") {
            tables.site_settings = tables.site_settings || [];
            const set = (k, v) => { const r = tables.site_settings.find((x) => x.key === k); if (r) r.value = v; else tables.site_settings.push({ id: `s-${k}`, key: k, value: v }); };
            const drop = (k) => { tables.site_settings = tables.site_settings.filter((x) => x.key !== k); };
            const kept = [];
            (page.published.sections || []).forEach((n) => {
              const m = /^(c|src|bg|href):([a-z0-9_]{1,60})$/.exec(n.props?.target || "");
              if (!m) return;
              if (n.props.reset) drop(m[2]);
              else if (typeof n.props.value === "string") { set(m[2], n.props.value); kept.push(m[2]); }
            });
            (old?.sections || []).forEach((n) => { const m = /^(c|src|bg|href):([a-z0-9_]{1,60})$/.exec(n.props?.target || ""); if (m && typeof n.props.value === "string" && !kept.includes(m[2])) drop(m[2]); });
          }
          state.writes.push({ table: "cms_pages", op: "rpc:publish", id: page.id, version });
          return ok({ id: page.id, version });
        }
        if (name === "cms_unpublish_page" && page) { Object.assign(page, { published: null, status: "draft" }); state.writes.push({ table: "cms_pages", op: "rpc:unpublish", id: page.id }); return ok(null); }
        if (name === "cms_restore_page_version" && page) {
          const v = (tables.cms_versions || []).find((x) => x.entity_id === page.id && x.version === args.p_version);
          if (v) page.draft = JSON.parse(JSON.stringify(v.doc));
          state.writes.push({ table: "cms_pages", op: "rpc:restore", id: page.id, version: args.p_version });
          return ok(null);
        }
        // Site-wide settings (Theme Settings, Navigation).
        const glob = (tables.cms_globals || []).find((r) => r.key === args.p_key);
        if (name === "cms_publish_global" && glob) {
          tables.cms_versions = tables.cms_versions || [];
          const version = tables.cms_versions.filter((v) => v.entity === "global" && v.entity_id === glob.key).length + 1;
          tables.cms_versions.push({ id: `g-${glob.key}-${version}`, entity: "global", entity_id: glob.key, version, doc: JSON.parse(JSON.stringify(glob.draft)), note: args.p_note || "", created_by: ADMIN.email, created_at: new Date().toISOString() });
          Object.assign(glob, { published: JSON.parse(JSON.stringify(glob.draft)), published_version: version });
          state.writes.push({ table: "cms_globals", op: "rpc:publish", key: glob.key, version });
          return ok({ version });
        }
        if (name === "cms_restore_global_version" && glob) {
          const v = (tables.cms_versions || []).find((x) => x.entity === "global" && x.entity_id === glob.key && x.version === args.p_version);
          if (v) { glob.draft = JSON.parse(JSON.stringify(v.doc)); if (args.p_publish) Object.assign(glob, { published: JSON.parse(JSON.stringify(v.doc)), published_version: v.version }); }
          state.writes.push({ table: "cms_globals", op: "rpc:restore", key: glob.key, version: args.p_version });
          return ok(null);
        }
        if (name === "cms_media_usage") {
          const u = args.p_url || "";
          const used = [];
          (tables.cms_pages || []).forEach((p) => { if (JSON.stringify([p.draft, p.published]).includes(u)) used.push({ place: p.kind === "overlay" ? "Visual Editor" : "Website Builder page", label: p.title }); });
          (tables.site_settings || []).forEach((r) => { if (String(r.value).includes(u)) used.push({ place: "Page text & photos", label: r.key }); });
          (tables.products || []).forEach((r) => { if (r.image === u) used.push({ place: "Product photo", label: r.name }); });
          return ok(u ? used : []);
        }
        return ok([]);
      },
      // A tiny file store, enough for the Media Library (tests can seed state.files).
      storage: { from: (bucket) => {
        state.files = state.files || {};
        return {
          upload: (path, file, opts) => { state.files[path] = { size: file?.size ?? 0, type: opts?.contentType || file?.type || "" }; state.writes.push({ table: `storage:${bucket}`, op: "upload", path, type: state.files[path].type, size: state.files[path].size }); return ok({ path }); },
          getPublicUrl: (path) => ({ data: { publicUrl: `https://example.supabase.co/storage/v1/object/public/${bucket}/${path}` } }),
          list: (prefix = "") => {
            const inside = Object.keys(state.files).filter((p) => (prefix ? p.startsWith(`${prefix}/`) : true)).map((p) => (prefix ? p.slice(prefix.length + 1) : p));
            const folders = [...new Set(inside.filter((p) => p.includes("/")).map((p) => p.split("/")[0]))].map((name) => ({ name, id: null }));
            const files = inside.filter((p) => !p.includes("/")).map((name) => ({ name, id: `f-${name}`, metadata: { size: state.files[`${prefix}/${name}`]?.size, mimetype: state.files[`${prefix}/${name}`]?.type } }));
            return ok([...folders, ...files]);
          },
          remove: (paths) => { paths.forEach((p) => delete state.files[p]); state.writes.push({ table: `storage:${bucket}`, op: "remove", paths }); return ok(paths); },
        };
      } },
      functions: { invoke: () => ok(null) },
      channel: () => { const ch = { on: () => ch, subscribe: () => ch }; return ch; },
      removeChannel: () => {},
    }),
  };
})();

// The admin opens in Simple mode for real owners; tests of the full tools
// start with "All tools" unless they chose a mode first (simple-mode.test.js).
try { if (!localStorage.getItem("disom-admin-mode")) localStorage.setItem("disom-admin-mode", "all"); } catch { /* Not available. */ }
