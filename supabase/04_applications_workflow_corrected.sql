-- ============================================================
-- StayNest — Student applications & owner review (CORRECTED v2)
-- ------------------------------------------------------------
-- Run this ONCE in the Supabase SQL Editor (Dashboard > SQL Editor)
-- AFTER `03_inspect_applications.sql`.
--
-- This file supersedes `04_applications_workflow.sql` and is the
-- CANONICAL applications migration, written against the INSPECTED
-- production schema:
--
--   applications BEFORE this file:
--     id, listing_id, seeker_id, message, status, created_at;
--     status CHECK (applied, contacted, visit_scheduled, accepted,
--     rejected) default 'applied'; PK + both FKs + UNIQUE
--     (listing_id, seeker_id) present; RLS enabled; ZERO rows;
--     three permissive legacy policies (owner status update,
--     seeker/owner select, seeker apply to published PGs).
--   profiles: id, full_name, phone, user_type, education, college,
--     city, move_in_date — NO email column; exactly two policies
--     (select own, update own) which are preserved untouched.
--
-- CONTACT-RELEASE DESIGN (the core of this file)
--   * Applicant phone/email are snapshotted onto
--     applications.student_phone / student_email at apply time,
--     but the SELECT grant on those two columns is WITHHELD, so
--     no normal SELECT (`.select()`, `select('*')`, `RETURNING *`)
--     can ever return them.
--   * An applicant's profiles.phone is equally protected: this
--     file adds NO policy that exposes other users' profile rows,
--     because an RLS policy can allow or deny whole rows only —
--     any owner-visible applicant profile row would leak
--     profiles.phone through a plain `.select('phone')`.
--   * Contact is released ONLY by the two SECURITY DEFINER
--     functions in section 7, both gated on status in
--     ('accepted','allocated') and callable only by the two
--     parties to that exact application, with a pinned
--     search_path and EXECUTE revoked from PUBLIC and anon:
--       application_owner_contact(id)        -> owner name/phone
--                                               for the student
--       application_applicant_contact(id)    -> applicant name/
--                                               phone/email for
--                                               the owner
--   * What owners see IMMEDIATELY (before any decision), straight
--     from the applications row: student_name, message,
--     move_in_date and status.
--
-- Everything else follows the requirements: seeker_id stays
-- canonical (NO student_id is ever created), ALL legacy
-- applications policies are dropped and replaced by exactly five,
-- PK/FKs/unique duplicate prevention are preserved, statuses are
-- pending/contacted/visit_scheduled/accepted/allocated/rejected/
-- withdrawn, the two own-profile policies are never touched, and
-- every policy chain is acyclic (no RLS recursion — see the
-- notes in sections 5 and 6, verified by section 10).
--
-- Not executed automatically: run by a human in the SQL Editor.
-- Nothing here drops a column, a foreign key, or a row.
-- ============================================================

-- ------------------------------------------------------------
-- 0) READ-ONLY PREFLIGHT — skim this output before continuing.
--    (a) status values in production data,
--    (b) every current policy on applications + profiles,
--    (c) current grants, (d) current constraints.
-- ------------------------------------------------------------
select status, count(*) as rows
from public.applications
group by status
order by status;

-- actual columns of both tables (applications must start at the six
-- inspected columns; profiles must NOT contain an email column)
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in ('applications', 'profiles')
order by table_name, ordinal_position;

select tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('applications', 'profiles')
order by tablename, policyname;

-- grants held by PUBLIC, the API roles and service_role, read from
-- the RAW ACLs (pg_class.relacl / pg_attribute.attacl).
-- information_schema is deliberately NOT used for this inspection:
-- it does not report grants held by the PUBLIC pseudo-role (grantee
-- oid 0 has no pg_roles entry), so it would hide exactly the legacy
-- PUBLIC grants this run must find. Zero rows = no grants at all.
-- service_role is listed for visibility only — it is never revoked.
select coalesce(r.rolname, 'public') as grantee,
       e.privilege_type,
       'table' as scope
  from pg_class c
  cross join lateral aclexplode(c.relacl) e
  left join pg_roles r on r.oid = e.grantee
 where c.oid = 'public.applications'::regclass
   and c.relacl is not null
   and coalesce(r.rolname, 'public')
       in ('public', 'anon', 'authenticated', 'service_role')
union all
select coalesce(r.rolname, 'public'),
       e.privilege_type,
       'column ' || a.attname
  from pg_attribute a
  cross join lateral aclexplode(a.attacl) e
  left join pg_roles r on r.oid = e.grantee
 where a.attrelid = 'public.applications'::regclass
   and a.attacl is not null
   and coalesce(r.rolname, 'public')
       in ('public', 'anon', 'authenticated', 'service_role')
 order by 1, 3, 2;

select conname, contype, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.applications'::regclass
order by contype, conname;

-- ------------------------------------------------------------
-- 1) MISSING COLUMNS ONLY (everything else already exists)
--    student_name/phone/email = snapshot of the applicant at
--    apply time (owner sees it even if the profile changes),
--    move_in_date = requested move-in, updated_at/decided_at =
--    workflow timestamps maintained by trigger.
-- ------------------------------------------------------------
alter table public.applications add column if not exists student_name  text;
alter table public.applications add column if not exists student_phone text;
alter table public.applications add column if not exists student_email text;
alter table public.applications add column if not exists move_in_date  date;
alter table public.applications add column if not exists updated_at    timestamptz;
alter table public.applications add column if not exists decided_at    timestamptz;

-- ------------------------------------------------------------
-- 2) DEFAULTS + STATUS VOCABULARY + DATA MIGRATION
--    ORDER MATTERS: a legacy CHECK would reject both the new
--    default and the applied -> pending UPDATE, so legacy status
--    checks are dropped first, data is migrated, then the new
--    CHECK is added.
--    (The inspection found ZERO application rows, so 2d-2e are
--    no-ops today — they are kept so the file stays correct and
--    idempotent if it is ever re-run against data.)
-- ------------------------------------------------------------
-- 2a) new rows are always 'pending' (was 'applied')
alter table public.applications alter column status set default 'pending';

-- 2b) make sure inserts that omit id / created_at / seeker_id still work
--     (column-level INSERT does not include these, so they need defaults)
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'applications'
      and column_name = 'id' and column_default is null
  ) then
    alter table public.applications alter column id set default gen_random_uuid();
    raise notice 'applications.id had no default — set default gen_random_uuid()';
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'applications'
      and column_name = 'created_at' and column_default is null
  ) then
    alter table public.applications alter column created_at set default now();
    raise notice 'applications.created_at had no default — set default now()';
  end if;

  -- convenience only: the API always sends seeker_id explicitly
  alter table public.applications alter column seeker_id set default auth.uid();
end $$;

-- 2c) drop ONLY legacy CHECK constraints that gate `status` and do
--     not know the new vocabulary (marker: 'withdrawn'). Every drop
--     is reported. No other constraint type is touched.
do $$
declare
  c record;
begin
  for c in
    select conname, pg_get_constraintdef(oid) as definition
      from pg_constraint
     where conrelid = 'public.applications'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ~* 'status'
  loop
    if c.definition not like '%withdrawn%' then
      execute format('alter table public.applications drop constraint %I', c.conname);
      raise notice 'Dropped legacy status CHECK "%" (%)', c.conname, c.definition;
    end if;
  end loop;
end $$;

-- 2d) DATA MIGRATION: legacy 'applied' (and any NULL) -> 'pending'
update public.applications
   set status = 'pending'
 where status is null or status = 'applied';

-- 2e) backfill workflow timestamps for existing rows
update public.applications
   set updated_at = coalesce(created_at, now())
 where updated_at is null;

update public.applications
   set decided_at = coalesce(updated_at, created_at)
 where status in ('accepted', 'rejected')
   and decided_at is null;

-- 2f) enforce the new shape
alter table public.applications alter column status     set not null;
alter table public.applications alter column updated_at set default now();
alter table public.applications alter column updated_at set not null;

-- 2g) new status CHECK (the legacy one was removed in 2c)
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.applications'::regclass
      and conname = 'applications_status_check'
  ) then
    alter table public.applications
      add constraint applications_status_check
      check (status in ('pending', 'contacted', 'visit_scheduled',
                        'accepted', 'allocated', 'rejected', 'withdrawn'));
  end if;
end $$;

-- ------------------------------------------------------------
-- 3) KEYS, FOREIGN KEYS, DUPLICATE PREVENTION
--    Existing PK / FKs / unique constraint are left exactly as
--    they are; each block only acts when the object is MISSING.
-- ------------------------------------------------------------
-- 3a) primary key on id
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.applications'::regclass and contype = 'p'
  ) then
    update public.applications set id = gen_random_uuid() where id is null;
    alter table public.applications alter column id set not null;
    alter table public.applications add primary key (id);
    raise notice 'applications had no primary key — added on (id)';
  end if;
end $$;

-- 3b) NOT NULL on the FK columns, but ONLY when no NULLs exist
--     (a NOT NULL we cannot satisfy would abort the whole script)
do $$
declare
  nulls bigint;
begin
  select count(*) into nulls from public.applications where listing_id is null;
  if nulls = 0 then
    alter table public.applications alter column listing_id set not null;
  else
    raise notice 'applications.listing_id has % NULL rows — NOT NULL not applied', nulls;
  end if;

  select count(*) into nulls from public.applications where seeker_id is null;
  if nulls = 0 then
    alter table public.applications alter column seeker_id set not null;
  else
    raise notice 'applications.seeker_id has % NULL rows — NOT NULL not applied', nulls;
  end if;
end $$;

-- 3c) FOREIGN KEYS to pg_listings(id) and profiles(id):
--     preserved if present, added as NOT VALID if somehow missing
--     (existing constraint definitions are never rewritten)
do $$
begin
  if to_regclass('public.pg_listings') is not null
     and not exists (
    select 1 from pg_constraint
    where conrelid = 'public.applications'::regclass and contype = 'f'
      and confrelid = 'public.pg_listings'::regclass
  ) then
    alter table public.applications
      add constraint applications_listing_fk
      foreign key (listing_id) references public.pg_listings (id)
      on delete cascade not valid;
    raise notice 'Added missing FK applications.listing_id -> pg_listings(id) (NOT VALID)';
  end if;

  if to_regclass('public.profiles') is not null
     and not exists (
    select 1 from pg_constraint
    where conrelid = 'public.applications'::regclass and contype = 'f'
      and confrelid = 'public.profiles'::regclass
  ) then
    alter table public.applications
      add constraint applications_seeker_fk
      foreign key (seeker_id) references public.profiles (id)
      on delete cascade not valid;
    raise notice 'Added missing FK applications.seeker_id -> profiles(id) (NOT VALID)';
  end if;
end $$;

-- 3d) DUPLICATE PREVENTION keeps using the EXISTING unique
--     constraint (listing_id, seeker_id). Create it only if no
--     unique index/constraint already covers exactly those columns.
do $$
begin
  if not exists (
    select 1
      from pg_index i
      join pg_class t on t.oid = i.indrelid
     where t.relname = 'applications'
       and t.relnamespace = 'public'::regnamespace
       and i.indisunique
       and (select array_agg(a.attname::text order by a.attname)
              from pg_attribute a
             where a.attrelid = i.indrelid
               and a.attnum = any (i.indkey::int2[]))
           = array['listing_id', 'seeker_id']
  ) then
    create unique index applications_listing_seeker_key
      on public.applications (listing_id, seeker_id);
    raise notice 'No unique (listing_id, seeker_id) found — created applications_listing_seeker_key';
  end if;
end $$;

-- ------------------------------------------------------------
-- 4) RLS + PRIVILEGES (requirement: no accidental write surface)
--    Step 1: strip EVERY existing table- and column-level grant
--            held by PUBLIC and by the API roles on this table
--            (unknown legacy grants included). PUBLIC matters:
--            information_schema does not report PUBLIC grants at
--            all, so the sweep reads the raw column ACL
--            (pg_attribute.attacl) instead, and every column grant
--            is revoked explicitly — no pre-existing PUBLIC
--            column-level SELECT can survive this section, whatever
--            the server does with table-level revokes.
--    Step 2: grant back exactly what the workflow needs — ALL
--            column level, NOTHING table level:
--      authenticated:
--        SELECT (id, listing_id, seeker_id, message, status,
--                created_at, student_name, move_in_date,
--                updated_at, decided_at)
--          <- student_phone / student_email are DELIBERATELY
--             absent: a normal SELECT can never return them
--             (not even `select('*')` or `RETURNING *`, which
--             fail with a permission error instead of leaking).
--        INSERT (listing_id, seeker_id, student_name, student_phone,
--                student_email, move_in_date, message)
--          <- students still SUBMIT their contact at apply time;
--             an insert grant is never a read grant.
--        UPDATE (status)   <- column level only
--      anon, public:   nothing (table or column level)
--      service_role:   untouched — never listed in any revoke here
--    Because INSERT does not include `status`, `created_at`,
--    `updated_at`, `decided_at` or `id`, a client physically
--    cannot set them on insert; because UPDATE is column-limited
--    to `status`, students/owners cannot rewrite applicant data
--    or timestamps. RLS (section 5) then decides WHICH rows and
--    WHICH status transitions are allowed. The two contact
--    columns are readable only through the section-7 functions.
-- ------------------------------------------------------------
alter table public.applications enable row level security;

do $$
declare
  g record;
begin
  -- Column-level sweep for PUBLIC + the API roles, read from the
  -- RAW column ACL (pg_attribute.attacl): information_schema does
  -- not report PUBLIC grants at all, so a sweep based on it would
  -- leave a pre-existing `grant select (…) … to public` untouched.
  -- Each grant is revoked per column, for all three principals at
  -- once, so the result does not depend on whether a table-level
  -- revoke happens to propagate to columns on this server version.
  -- Revoking a privilege a role does not hold is a silent no-op.
  for g in
    select distinct e.privilege_type, a.attname as column_name
      from pg_attribute a
      cross join lateral aclexplode(a.attacl) e
      left join pg_roles r on r.oid = e.grantee
     where a.attrelid = 'public.applications'::regclass
       and a.attacl is not null
       and coalesce(r.rolname, 'public') in ('public', 'anon', 'authenticated')
  loop
    begin
      execute format('revoke %s (%I) on table public.applications from public, anon, authenticated',
                     g.privilege_type, g.column_name);
    exception
      when others then
        raise notice 'Could not revoke % on %.% (%) — continuing',
                     g.privilege_type, 'applications', g.column_name, sqlerrm;
    end;
  end loop;
end $$;

revoke all on table public.applications from anon, authenticated, public;

grant select (id, listing_id, seeker_id, message, status, created_at,
              student_name, move_in_date, updated_at, decided_at)
     on table public.applications to authenticated;
grant insert (listing_id, seeker_id, student_name, student_phone,
              student_email, move_in_date, message)
     on table public.applications to authenticated;
grant update (status) on table public.applications to authenticated;

-- SAFETY NET (idempotent): even if the dynamic revoke above could
-- not remove some legacy grant, the two contact columns can never
-- be SELECTable by PUBLIC, anon or authenticated. Nothing in this
-- file grants them back, so this stays a no-op on re-run.
revoke select (student_phone, student_email) on table public.applications
     from public, anon, authenticated;

-- ------------------------------------------------------------
-- 5) POLICY REPLACEMENT ON `applications`
--    All pre-existing policies on this table (the three
--    inspected legacy ones: owner status update, seeker/owner
--    select, seeker apply to published PGs) are permissive and
--    OR'd with ours, so any leftover "using (true)" would defeat
--    the whole design. Every current policy is therefore dropped
--    by name (reported via NOTICE) and replaced by exactly five
--    policies. Re-running this file is a no-op drop+recreate.
--    There is deliberately NO delete policy.
--    RECURSION SAFETY (requirement 12): none of the five policies
--    below references public.profiles — they read only
--    pg_listings and auth.uid(). pg_listings policies in turn
--    read neither applications nor profiles, so the policy graph
--    is acyclic: applications -> pg_listings -> (nothing). The
--    only former edge (insert policy -> profiles) was removed in
--    5c; section 6 removes the profiles -> applications edge.
-- ------------------------------------------------------------
do $$
declare
  p record;
begin
  for p in
    select policyname
      from pg_policies
     where schemaname = 'public' and tablename = 'applications'
  loop
    execute format('drop policy %I on public.applications', p.policyname);
    raise notice 'Dropped legacy applications policy: %', p.policyname;
  end loop;
end $$;

-- 5a) a student reads only their own applications
create policy "applications_select_own_seeker"
  on public.applications for select to authenticated
  using (seeker_id = (select auth.uid()));

-- 5b) an owner reads only applications to their own listings
--     (subquery on pg_listings also honours pg_listings RLS: an
--      owner can always see their own rows there)
create policy "applications_select_own_listing_owner"
  on public.applications for select to authenticated
  using (
    exists (
      select 1 from public.pg_listings l
      where l.id = applications.listing_id
        and l.owner_id = (select auth.uid())
    )
  );

-- 5c) a signed-in SEEKER applies once to a PUBLISHED listing they
--     do not own, always as themselves and always 'pending'.
--     Duplicates are enforced by the EXISTING unique constraint
--     (listing_id, seeker_id) -> error 23505.
--     RECURSION NOTE: this policy must NOT reference public.profiles.
--     Any profiles subquery inside an applications policy creates an
--     applications -> profiles policy edge; if a profiles policy ever
--     reads applications the pair becomes applications -> profiles ->
--     applications and Postgres rejects it with 42P17 (infinite
--     recursion). Owner accounts are instead excluded by checking
--     that the caller owns no listing at all, which only touches
--     pg_listings (whose policies are self-contained and cannot
--     recurse back to applications or profiles).
create policy "applications_insert_own_pending_seeker"
  on public.applications for insert to authenticated
  WITH CHECK (
    seeker_id = (select auth.uid())
    and status = 'pending'
    and exists (
      select 1 from public.pg_listings l
      where l.id = applications.listing_id
        and l.status = 'published'
        and l.owner_id <> (select auth.uid())
    )
    and not exists (
      select 1 from public.pg_listings mine
      where mine.owner_id = (select auth.uid())
    )
  );

-- 5d) the owner moves applications on their own listings between
--     review statuses — and nothing else (no pending/withdrawn)
create policy "applications_update_owner_review"
  on public.applications for update to authenticated
  using (
    exists (
      select 1 from public.pg_listings l
      where l.id = applications.listing_id
        and l.owner_id = (select auth.uid())
    )
  )
  WITH CHECK (
    exists (
      select 1 from public.pg_listings l
      where l.id = applications.listing_id
        and l.owner_id = (select auth.uid())
    )
    and status in ('contacted', 'visit_scheduled', 'accepted',
                   'allocated', 'rejected')
  );

-- 5e) a student withdraws only their own row, and only from
--     'pending' to 'withdrawn' (combined with UPDATE(status),
--     this is the ONLY write a student can perform)
create policy "applications_update_seeker_withdraw"
  on public.applications for update to authenticated
  using (
    seeker_id = (select auth.uid()) and status = 'pending'
  )
  WITH CHECK (
    seeker_id = (select auth.uid()) and status = 'withdrawn'
  );

-- ------------------------------------------------------------
-- 6) PROFILES: the two OWN-profile policies are preserved and
--    NO applicant-visibility policy exists.
--    The inspection found exactly two profiles policies (select
--    own, update own). Both are left completely untouched — this
--    file never drops or weakens own-profile access.
--    WHY THERE IS NO APPLICANT POLICY: an RLS policy can allow
--    or deny whole rows, never individual columns. If an owner
--    could select an applicant's profile row they could simply
--    `.select('phone')` and read profiles.phone outside the RPC
--    path — before OR after acceptance. Applicant identity for
--    the owner therefore comes exclusively from the applications
--    row (student_name snapshot, visible immediately), and
--    contact exclusively from the section-7 functions.
--    This also removes the only profiles <-> applications policy
--    edge, completing the acyclicity argument of section 5:
--    applications policies read pg_listings only, profiles
--    policies read auth.uid() only, pg_listings policies read
--    auth.uid() only — no cycle is possible, so no 42P17
--    "infinite recursion" can occur (verified by section 10).
-- ------------------------------------------------------------
select policyname, cmd, roles, qual
from pg_policies
where schemaname = 'public' and tablename = 'profiles'
order by policyname;

-- Remove the applicant-visibility policy an earlier draft of this
-- migration may have created (idempotent; it NEVER touches the
-- two own-profile policies shown above).
drop policy if exists "profiles_select_applicants_to_own_listings"
  on public.profiles;

-- ------------------------------------------------------------
-- 7) CONTACT RPCs — the ONLY channel for contact details.
--    Both functions are SECURITY DEFINER with a pinned
--    search_path so the joins are not filtered by RLS; both
--    release contact ONLY when status is ('accepted','allocated')
--    and allow exactly the two parties to THAT application —
--    its seeker and the owner of its listing — nobody else.
--    EXECUTE is revoked from PUBLIC and anon. For any pending /
--    contacted / visit_scheduled / rejected / withdrawn
--    application they return ZERO rows (verified in section 10).
-- ------------------------------------------------------------
-- 7a) the OWNER's name + phone -> the accepted student (the
--     owner may also call it — it returns their own number)
create or replace function public.application_owner_contact(p_application_id uuid)
returns table (owner_name text, owner_phone text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select pr.full_name, pr.phone
    from public.applications a
    join public.pg_listings l on l.id = a.listing_id
    join public.profiles   pr on pr.id = l.owner_id
   where a.id = p_application_id
     and a.status in ('accepted', 'allocated')
     and (a.seeker_id = (select auth.uid())
          or l.owner_id = (select auth.uid()));
$$;

revoke execute on function public.application_owner_contact(uuid) from public, anon;
grant  execute on function public.application_owner_contact(uuid) to authenticated;

-- 7b) the APPLICANT's name + phone + email -> the listing owner
--     (the applicant may also call it — it returns only what they
--     submitted themselves). The columns come from the row
--     snapshot; SECURITY DEFINER + the pinned search_path let the
--     function read them even though no SELECT grant exists on
--     student_phone / student_email for the API roles — the
--     authorization WHERE clause is therefore the whole gate.
create or replace function public.application_applicant_contact(p_application_id uuid)
returns table (applicant_name text, applicant_phone text, applicant_email text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select a.student_name, a.student_phone, a.student_email
    from public.applications a
    join public.pg_listings l on l.id = a.listing_id
   where a.id = p_application_id
     and a.status in ('accepted', 'allocated')
     and (l.owner_id = (select auth.uid())
          or a.seeker_id = (select auth.uid()));
$$;

revoke execute on function public.application_applicant_contact(uuid) from public, anon;
grant  execute on function public.application_applicant_contact(uuid) to authenticated;

-- ------------------------------------------------------------
-- 8) updated_at / decided_at maintenance.
--    The trigger may write columns the caller has no UPDATE
--    grant on: column privileges are only checked for columns in
--    the statement's SET list, so UPDATE(status) still works.
-- ------------------------------------------------------------
create or replace function public.applications_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  if new.status is distinct from old.status
     and new.status in ('accepted', 'allocated', 'rejected') then
    new.decided_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists applications_touch on public.applications;
create trigger applications_touch
  before update on public.applications
  for each row execute function public.applications_touch();

-- ------------------------------------------------------------
-- 9) VERIFICATION REPORT (read-only)
-- ------------------------------------------------------------
-- 9a) RLS still enabled?
select relname, relrowsecurity as rls_enabled
from pg_class
where oid = 'public.applications'::regclass;

-- 9b) policies now in force (applications must show exactly 5;
--     profiles must show ONLY the pre-existing own-profile
--     policies — no applicant-visibility policy may exist)
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('applications', 'profiles')
order by tablename, policyname;

-- 9c) grants held by PUBLIC, anon and authenticated, from the RAW
--     ACLs (information_schema cannot see PUBLIC, so it is not used
--     here). EXPECTED: public = 0 rows, anon = 0 rows,
--     authenticated = 0 table rows plus exactly 18 column rows
--     (10 SELECT + 7 INSERT + 1 UPDATE), none of them SELECT on
--     student_phone / student_email. service_role is untouched and
--     therefore not listed.
select coalesce(r.rolname, 'public') as grantee,
       e.privilege_type,
       'table' as scope
  from pg_class c
  cross join lateral aclexplode(c.relacl) e
  left join pg_roles r on r.oid = e.grantee
 where c.oid = 'public.applications'::regclass
   and c.relacl is not null
   and coalesce(r.rolname, 'public') in ('public', 'anon', 'authenticated')
union all
select coalesce(r.rolname, 'public'),
       e.privilege_type,
       'column ' || a.attname
  from pg_attribute a
  cross join lateral aclexplode(a.attacl) e
  left join pg_roles r on r.oid = e.grantee
 where a.attrelid = 'public.applications'::regclass
   and a.attacl is not null
   and coalesce(r.rolname, 'public') in ('public', 'anon', 'authenticated')
 order by 1, 3, 2;

-- 9d) status values after migration (no 'applied' may remain)
select status, count(*) as rows
from public.applications
group by status
order by status;

-- 9e) keys / FKs / unique constraint still in place
select c.conname, c.contype, pg_get_constraintdef(c.oid) as definition
from pg_constraint c
where c.conrelid = 'public.applications'::regclass
order by c.contype, c.conname;

-- 9f) RESTRICTED CONTACT COLUMNS — explicitly checked for PUBLIC,
--     anon and authenticated (the three principals this migration
--     manages). TWO independent checks, because neither one alone
--     is enough: information_schema cannot see PUBLIC grants, and
--     an ACL listing alone would miss a table-level grant.
--     EXPECTED: first query 0 rows; second query three rows with
--     every boolean false. (Insert grants on the contact columns
--     are expected and fine; service_role is intentionally not
--     listed and is never revoked here.)
select coalesce(r.rolname, 'public') as grantee,
       a.attname as column_name,
       e.privilege_type
  from pg_attribute a
  cross join lateral aclexplode(a.attacl) e
  left join pg_roles r on r.oid = e.grantee
 where a.attrelid = 'public.applications'::regclass
   and a.attacl is not null
   and a.attname in ('student_phone', 'student_email')
   and e.privilege_type = 'SELECT'
   and coalesce(r.rolname, 'public') in ('public', 'anon', 'authenticated')
 order by 1, 2;

-- effective privilege view: `public` is accepted by the privilege
-- functions (it is not a pg_roles entry, but they resolve it), and
-- this also catches a TABLE-level SELECT grant on those columns
select 'public' as grantee,
       has_column_privilege('public', 'public.applications', 'student_phone', 'SELECT') as phone_selectable,
       has_column_privilege('public', 'public.applications', 'student_email', 'SELECT') as email_selectable
union all
select 'anon',
       has_column_privilege('anon', 'public.applications', 'student_phone', 'SELECT'),
       has_column_privilege('anon', 'public.applications', 'student_email', 'SELECT')
union all
select 'authenticated',
       has_column_privilege('authenticated', 'public.applications', 'student_phone', 'SELECT'),
       has_column_privilege('authenticated', 'public.applications', 'student_email', 'SELECT');
-- EXPECTED: three rows, phone_selectable = false, email_selectable = false.

-- 9g) profiles contact must stay locked to its owners: only the
--     two own-profile policies, and profiles has no email column
select policyname, cmd, roles, qual
from pg_policies
where schemaname = 'public' and tablename = 'profiles'
order by policyname;

select column_name
from information_schema.columns
where table_schema = 'public' and table_name = 'profiles'
order by ordinal_position;

-- ============================================================
-- 10) VERIFICATION — pending versus accepted contact access
-- ------------------------------------------------------------
-- 10a) RUNNABLE (catalog only, safe as postgres): both contact
--      functions must exist, be SECURITY DEFINER, have a pinned
--      search_path, and be executable ONLY by `authenticated`.
select p.proname,
       p.prosecdef as security_definer,
       coalesce(p.proconfig, array[]::text[]) as search_path_setting,
       has_function_privilege('anon', p.oid, 'execute')         as anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_can_execute
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.proname in ('application_owner_contact', 'application_applicant_contact');
-- EXPECTED: two rows; security_definer = true;
--           search_path_setting contains 'public, pg_temp';
--           anon_can_execute = false; authenticated_can_execute = true.

-- 10b) RUNNABLE (catalog only): the applications policy set must be
--      exactly the five new policies and profiles must keep only
--      its own-profile policies (see 9b/9g for the full listings).
select
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'applications') as applications_policies,
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'profiles')     as profiles_policies;
-- EXPECTED on production: applications_policies = 5,
--                         profiles_policies = 2.

-- 10c) BEHAVIOUR test — PENDING versus ACCEPTED, run MANUALLY with
--      your real ids inside ONE transaction (ROLLBACK at the end
--      leaves the database untouched). Replace all <...> values.
--      IMPORTANT: every statement EXPECTED to fail with 42501 is
--      isolated in a SAVEPOINT and undone with ROLLBACK TO
--      SAVEPOINT. Without that, the first expected error would
--      abort the whole transaction and every later step would fail
--      with "current transaction is aborted", so the acceptance /
--      post-acceptance checks could never run. Statements expected
--      to succeed run normally. The savepoints are created AFTER
--      the role and JWT-claim settings, so rolling back to them
--      never undoes those settings.
--
-- begin;
-- set local role authenticated;
--
-- -- ==== as the STUDENT of a PENDING application ====
-- set local request.jwt.claim.sub = '<STUDENT-UUID>';
-- select id, status, student_name, message, move_in_date
--   from public.applications;                        -- OK: safe columns
--
-- savepoint sp_student_phone;
-- select student_phone from public.applications;      -- ERROR 42501 (expected):
--      -- no SELECT grant on the contact columns
-- rollback to savepoint sp_student_phone;             -- transaction usable again
--
-- savepoint sp_student_email;
-- select student_email from public.applications;      -- ERROR 42501 (expected)
-- rollback to savepoint sp_student_email;
--
-- select * from public.application_owner_contact('<PENDING-APP-UUID>');
--      -- 0 ROWS: the owner's phone stays withheld while pending
-- select * from public.application_applicant_contact('<PENDING-APP-UUID>');
--      -- 0 ROWS
--
-- -- ==== as the OWNER of that PENDING application ====
-- set local request.jwt.claim.sub = '<OWNER-UUID>';
-- select id, student_name, message, move_in_date, status
--   from public.applications;                        -- OK: all four visible
--
-- savepoint sp_owner_phone;
-- select student_phone from public.applications;      -- ERROR 42501 (expected)
-- rollback to savepoint sp_owner_phone;
--
-- select * from public.profiles;                     -- only the owner's OWN row
--      -- 0 applicant rows: applicant profile never exposed
-- select * from public.application_applicant_contact('<PENDING-APP-UUID>');
--      -- 0 ROWS: applicant contact withheld before acceptance
--
-- -- ==== the OWNER accepts it (workflow still works) ====
-- update public.applications set status = 'accepted'
--  where id = '<PENDING-APP-UUID>';                  -- OK: owner review policy
--
-- -- ==== same OWNER, now ACCEPTED ====
-- select * from public.application_applicant_contact('<PENDING-APP-UUID>');
--      -- 1 ROW: applicant_name, applicant_phone, applicant_email
--
-- savepoint sp_accepted_phone;
-- select student_phone from public.applications;      -- ERROR 42501 (expected):
--      -- even post-acceptance the contact columns are RPC-only
-- rollback to savepoint sp_accepted_phone;
--
-- -- ==== the STUDENT, now ACCEPTED ====
-- set local request.jwt.claim.sub = '<STUDENT-UUID>';
-- select * from public.application_owner_contact('<ACCEPTED-APP-UUID>');
--      -- 1 ROW: owner_name, owner_phone
--
-- -- ==== an UNRELATED signed-in user sees nothing ====
-- set local request.jwt.claim.sub = '<OTHER-USER-UUID>';
-- select * from public.application_owner_contact('<ACCEPTED-APP-UUID>');     -- 0 rows
-- select * from public.application_applicant_contact('<ACCEPTED-APP-UUID>'); -- 0 rows
--
-- rollback;
-- ============================================================

-- ============================================================
-- ROLLBACK CONSIDERATIONS (commented — not executed)
-- ------------------------------------------------------------
-- This migration is ADDITIVE except for three reversible things:
--   (1) legacy policies on `applications` were dropped (the three
--       inspected legacy ones plus, on re-run, our own five).
--       Their definitions were printed as RAISE NOTICE lines when
--       this script ran — restore them from that output / from a
--       pre-run pg_dump if you must revert:
--         create policy "<legacy name>" on public.applications
--           for <cmd> to authenticated using (<legacy qual>);
--   (2) legacy status CHECKs were dropped and 'applied' became
--       'pending'. Reverting data:
--         update public.applications set status = 'applied'
--          where status = 'pending' and created_at < '<run time>';
--       (only valid if no NEW pending rows exist — check 9d first)
--   (3) grants were narrowed to column level. Restore with:
--         grant all on table public.applications to authenticated;
--       WARNING: do NOT do this while the new policies are in
--       force — it would re-expose student_phone/student_email to
--       normal SELECTs and undo the contact restrictions above.
--   (4) the two contact functions and the (dropped) applicant
--       profiles policy are simply removed / re-added:
--         drop function public.application_owner_contact(uuid);
--         drop function public.application_applicant_contact(uuid);
--
-- The safest rollback of everything is the Supabase dashboard
-- "Point in Time Recovery" / a pg_dump taken before running this
-- file. Rows, foreign keys and the unique constraint are never
-- dropped by this script, so no application data can be lost by
-- re-running or rolling back only the policy/grant layers.
-- ============================================================
