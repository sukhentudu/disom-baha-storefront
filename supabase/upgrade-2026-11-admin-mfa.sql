-- Disom Baha: two-step login (MFA) for admins (CMS Phase 2, increment 2). Safe to run again.
--
-- is_admin() is the check behind every admin rule and admin function. From
-- now on, an admin who has set up two-step login (a verified authenticator-app
-- factor) only counts as an admin in sessions where the code was entered
-- (JWT claim aal = 'aal2'). An admin without two-step login keeps working
-- exactly as before, so nothing changes until the admin turns it on in
-- Admin → Security & Profile.
--
-- Lost phone? In the Supabase dashboard: Authentication → Users → the admin →
-- delete the MFA factor. The admin can then sign in with the password alone
-- and set up two-step login again.

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid())
     and (
       coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2'
       or not exists (select 1 from auth.mfa_factors f
                       where f.user_id = auth.uid() and f.status = 'verified')
     );
$$;

grant execute on function public.is_admin() to anon, authenticated;
