-- ============================================================
-- StayNest — Secure owner onboarding (v1)
-- ------------------------------------------------------------
-- Run this ONCE in the Supabase SQL Editor (Dashboard > SQL Editor)
-- or apply it with the Supabase CLI (`supabase db push`).
--
-- Design
--   * Users SUBMIT an owner application. They can never approve it.
--   * `profiles.user_type` is never writable from the browser:
--     column-level grants remove it from the client's UPDATE/INSERT
--     surface, so RLS row rules can't be abused to self-grant 'owner'.
--   * Approval happens only through `approve_owner_application()`,
--     a SECURITY DEFINER function whose EXECUTE is revoked from
--     anon/authenticated — callable by service_role or SQL Editor.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Owner applications
-- ------------------------------------------------------------
create table if not exists public.owner_applications (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  full_name       text not null check (char_length(btrim(full_name)) between 2 and 120),
  phone           text not null check (char_length(regexp_replace(phone, '\D', '', 'g')) between 7 and 15),
  city            text not null check (char_length(btrim(city)) between 2 and 80),
  contact_details text not null default '' check (char_length(contact_details) <= 1000),
  status          text not null default 'pending'
                    check (status in ('pending', 'approved', 'rejected')),
  created_at      timestamptz not null default now(),
  decided_at      timestamptz,
  decided_by      text
);

-- At most one open application per user; re-applying after a
-- rejection is allowed.
create unique index if not exists owner_applications_one_pending
  on public.owner_applications (user_id)
  where status = 'pending';

-- ------------------------------------------------------------
-- 2) RLS: users read/insert ONLY their own row, and only as 'pending'.
--    There is deliberately NO update/delete policy for clients, so a
--    browser session can never change `status`.
-- ------------------------------------------------------------
alter table public.owner_applications enable row level security;

drop policy if exists "owner_applications_select_own" on public.owner_applications;
create policy "owner_applications_select_own"
  on public.owner_applications for select
  using (auth.uid() = user_id);

drop policy if exists "owner_applications_insert_own_pending" on public.owner_applications;
create policy "owner_applications_insert_own_pending"
  on public.owner_applications for insert
  with check (auth.uid() = user_id and status = 'pending');

-- ------------------------------------------------------------
-- 3) Harden profiles: RLS decides WHICH ROWS a role touches,
--    column grants decide WHICH COLUMNS it may write.
--    Without this, any signed-in user could run
--      update profiles set user_type = 'owner' where id = auth.uid()
--    if the existing UPDATE policy is a plain `auth.uid() = id`.
--
--    Profile editing only ever sends these six columns (see
--    EDITABLE_PROFILE_COLUMNS in src/context/AuthContext.tsx), so
--    this grant list matches the app exactly.
-- ------------------------------------------------------------
revoke update on table public.profiles from anon, authenticated;
grant update (full_name, phone, education, college, city, move_in_date)
     on table public.profiles
     to authenticated;

-- OPTIONAL (recommended). Uncomment if your signup profile row is
-- created by a SECURITY DEFINER trigger (the standard Supabase
-- pattern). It closes the last path to writing `user_type`:
-- a user whose row is missing could otherwise insert one with
-- user_type = 'owner'.
--
-- revoke insert on table public.profiles from anon, authenticated;
-- grant insert (full_name, phone, education, college, city, move_in_date)
--      on table public.profiles
--      to authenticated;

-- ------------------------------------------------------------
-- 4) Approval: the ONLY supported way to promote an account.
--    SECURITY DEFINER + revoked EXECUTE means anon/authenticated
--    cannot call it; RLS is bypassed by the definer's privileges
--    for the two updates inside a single transaction.
-- ------------------------------------------------------------
create or replace function public.approve_owner_application(p_application_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
begin
  select user_id
    into v_user_id
    from public.owner_applications
   where id = p_application_id
     and status = 'pending';

  if v_user_id is null then
    raise exception 'No pending owner application with id %', p_application_id;
  end if;

  update public.owner_applications
     set status      = 'approved',
         decided_at  = now(),
         decided_by  = 'approve_owner_application'
   where id = p_application_id;

  -- The promotion itself. Never exposed to the client.
  update public.profiles
     set user_type = 'owner'
   where id = v_user_id;
end;
$$;

revoke execute on function public.approve_owner_application(uuid) from public;
revoke execute on function public.approve_owner_application(uuid) from anon;
revoke execute on function public.approve_owner_application(uuid) from authenticated;
grant  execute on function public.approve_owner_application(uuid) to service_role;
grant  execute on function public.approve_owner_application(uuid) to postgres;

-- ------------------------------------------------------------
-- 5) Handy queries for local development
-- ------------------------------------------------------------
-- List applications (SQL Editor / admin only):
--   select id, user_id, full_name, phone, city, status, created_at
--     from public.owner_applications
--    order by created_at desc;
--
-- APPROVE one (this is the whole approval step):
--   select public.approve_owner_application('<application-id>');
--
-- REJECT one (no function needed — plain admin SQL):
--   update public.owner_applications
--      set status = 'rejected', decided_at = now(), decided_by = 'sql-editor'
--    where id = '<application-id>';
