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

  function query() {
    const result = { data: [], error: null, count: 0 };
    const builder = new Proxy({}, {
      get(_, prop) {
        if (prop === "then") return (resolve, reject) => Promise.resolve(result).then(resolve, reject);
        if (prop === "single" || prop === "maybeSingle") return () => Promise.resolve({ data: null, error: null });
        return () => builder;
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
      from: () => query(),
      // Same rule as public.is_admin(): listed admin, and the code entered if two-step login is on.
      rpc(name) {
        if (name === "is_admin") {
          const user = state.session?.user;
          return ok(Boolean(user && user.id === ADMIN.id && (state.session.aal === "aal2" || verified().length === 0)));
        }
        return ok([]);
      },
      storage: { from: () => ({ upload: () => ok({}), getPublicUrl: () => ({ data: { publicUrl: "" } }), list: () => ok([]) }) },
      functions: { invoke: () => ok(null) },
      channel: () => { const ch = { on: () => ch, subscribe: () => ch }; return ch; },
      removeChannel: () => {},
    }),
  };
})();
