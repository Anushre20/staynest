-- ============================================================
-- StayNest — Student applications & owner review (v1)
-- ------------------------------------------------------------
-- Run this ONCE in the Supabase SQL Editor (Dashboard > SQL Editor)
-- AFTER `03_inspect_applications.sql`.
--
-- Design
--   * `applications` is the EXISTING table: this file only ADDS the
--     columns, constraints, grants, policies and trigger it is
--     missing. Nothing is dropped except (a) our own objects when
--     re-run, and (b) a legacy CHECK constraint on `status` that
--     would reject the new status vocabulary — those are reported
--     with RAISE NOTICE so you can see exactly what changed.
--   * Statuses: pending → contacted / visit_scheduled → accepted or
--     rejected; a student may only move their own `pending` row to
--     `withdrawn`.
--   * Students INSERT/SELECT only their own rows; owners SELECT/
--     UPDATE only rows whose listing they own. There is NO delete
--     policy and NO anon access at all.
--   * Column-level grant: `authenticated` may UPDATE only `status`,
--     so names/phones/messages can never be rewritten through the API.
--   * Owner contact = the owner's `profiles.phone` (no new column):
--     it is handed to an accepted applicant only through the
--     SECURITY DEFINER function `application_owner_contact`.
--   * RLS stays enabled everywhere; no service-role key is used.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Table + canonical columns (no-op when they already exist)
-- ------------------------------------------------------------
create table if not exists public.applications (
  id            uuid primary key default gen_random_uuid(),
  listing_id    uuid not null,
  student_id    uuid not null default auth.uid(),
  student_name  text,
  student_phone text,
  student_email text,
  move_in_date  date,
  message       text,
  status        text not null default 'pending',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  decided_at    timestamptz
);

alter table public.applications add column if not exists id            uuid default gen_random_uuid();
alter table public.applications add column if not exists listing_id    uuid;
alter table public.applications add column if not exists student_id    uuid default auth.uid();
alter table public.applications add column if not exists student_name  text;
alter table public.applications add column if not exists student_phone text;
alter table public.applications add column if not exists student_email text;
alter table public.applications add column if not exists move_in_date  date;
alter table public.applications add column if not exists message       text;
alter table public.applications add column if not exists status        text default 'pending';
alter table public.applications add column if not exists created_at    timestamptz default now();
alter table public.applications add column if not exists updated_at    timestamptz default now();
alter table public.applications add column if not exists decided_at    timestamptz;

-- ------------------------------------------------------------
-- 2) Repair a pre-existing table so the new columns are usable:
--      * primary key on `id` (uuid or integer legacy ids both work)
--      * NOT NULL + default on status/created_at/updated_at
--      * a type-appropriate DEFAULT for any legacy NOT NULL column
--        our INSERTs do not populate (otherwise inserts would fail)
-- ------------------------------------------------------------
do $$
declare
  col        record;
  id_type    text;
  id_default text;
begin
  -- 2a) primary key
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.applications'::regclass and contype = 'p'
  ) then
    select data_type into id_type
      from information_schema.columns
     where table_schema = 'public' and table_name = 'applications'
       and column_name = 'id';

    if id_type = 'uuid' then
      update public.applications set id = gen_random_uuid() where id is null;
      alter table public.applications alter column id set default gen_random_uuid();
      alter table public.applications alter column id set not null;
      alter table public.applications add primary key (id);
    elsif id_type in ('integer', 'bigint') then
      execute 'create sequence if not exists public.applications_id_seq';
      id_default := case when id_type = 'bigint'
                         then 'nextval(''public.applications_id_seq'')'
                         else 'nextval(''public.applications_id_seq'')::integer' end;
      execute format('alter table public.applications alter column id set default %s', id_default);
      update public.applications set id = nextval('public.applications_id_seq') where id is null;
      alter table public.applications alter column id set not null;
      alter table public.applications add primary key (id);
    else
      raise notice 'applications.id has type % — primary key left for manual review', id_type;
    end if;
  end if;

  -- 2b) status / timestamps: fill nulls, then enforce NOT NULL
  update public.applications set status     = 'pending' where status is null;
  update public.applications set created_at = now()     where created_at is null;
  update public.applications set updated_at = now()     where updated_at is null;
  alter table public.applications alter column status     set not null;
  alter table public.applications alter column created_at set not null;
  alter table public.applications alter column updated_at set not null;

  -- 2c) legacy NOT NULL columns our INSERTs omit need a default
  for col in
    select column_name, data_type
      from information_schema.columns
     where table_schema = 'public' and table_name = 'applications'
       and is_nullable = 'NO'
       and column_default is null
       and column_name not in ('id', 'listing_id', 'student_id', 'status',
                               'created_at', 'updated_at')
  loop
    case col.data_type
      when 'uuid'                then execute format('alter table public.applications alter column %I set default gen_random_uuid()', col.column_name);
      when 'text'                then execute format('alter table public.applications alter column %I set default ''''', col.column_name);
      when 'character varying'   then execute format('alter table public.applications alter column %I set default ''''', col.column_name);
      when 'integer'             then execute format('alter table public.applications alter column %I set default 0', col.column_name);
      when 'bigint'              then execute format('alter table public.applications alter column %I set default 0', col.column_name);
      when 'numeric'             then execute format('alter table public.applications alter column %I set default 0', col.column_name);
      when 'double precision'    then execute format('alter table public.applications alter column %I set default 0', col.column_name);
      when 'boolean'             then execute format('alter table public.applications alter column %I set default false', col.column_name);
      when 'date'                then execute format('alter table public.applications alter column %I set default current_date', col.column_name);
      when 'timestamp with time zone' then execute format('alter table public.applications alter column %I set default now()', col.column_name);
      when 'timestamp without time zone' then execute format('alter table public.applications alter column %I set default now()', col.column_name);
      else raise notice 'applications.% is NOT NULL with no default (type %) — add a default manually if inserts fail', col.column_name, col.data_type;
    end case;
  end loop;
end $$;

-- ------------------------------------------------------------
-- 3) Status vocabulary
--      * drop a LEGACY check on `status` that would reject the new
--        values (reported with a NOTICE — nothing else is dropped)
--      * add our own check, NOT VALID so existing rows are untouched
-- ------------------------------------------------------------
do $$
declare
  c record;
begin
  for c in
    select conname, pg_get_constraintdef(oid) as def
      from pg_constraint
     where conrelid = 'public.applications'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ~* '\bstatus\b'
  loop
    if c.def not like '%pending%' then
      execute format('alter table public.applications drop constraint %I', c.conname);
      raise notice 'Dropped legacy status check "%" (%)', c.conname, c.def;
    end if;
  end loop;
end $$;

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
                        'accepted', 'allocated', 'rejected', 'withdrawn'))
      not valid;
  end if;
end $$;

-- ------------------------------------------------------------
-- 4) Foreign key to `pg_listings` (NOT VALID: enforced for every
--    new row, existing rows are never re-validated) + a partial
--    unique index that makes duplicate applications impossible.
-- ------------------------------------------------------------
do $$
begin
  if to_regclass('public.pg_listings') is not null
     and not exists (
    select 1 from pg_constraint
     where conrelid = 'public.applications'::regclass
       and conname = 'applications_listing_fk'
  ) then
    alter table public.applications
      add constraint applications_listing_fk
      foreign key (listing_id) references public.pg_listings (id)
      on delete cascade not valid;
  end if;
end $$;

do $$
begin
  create unique index if not exists applications_one_per_student_listing
    on public.applications (listing_id, student_id)
    where listing_id is not null and student_id is not null;
exception
  when unique_violation or others then
    raise notice 'Could not create applications_one_per_student_listing (%) — duplicates are still blocked by the INSERT policy and the app', sqlerrm;
end $$;

-- ------------------------------------------------------------
-- 5) RLS: enabled (never disabled) + grants for `authenticated`
--    only. UPDATE is column-restricted to `status`.
-- ------------------------------------------------------------
alter table public.applications enable row level security;

revoke update on table public.applications from authenticated;
grant select, insert on table public.applications to authenticated;
grant update (status) on table public.applications to authenticated;

-- ------------------------------------------------------------
-- 6) Policies
--    (drop-if-exists uses OUR names only, so re-running is a no-op
--     and no pre-existing policy of yours is ever removed)
-- ------------------------------------------------------------
-- 6a) the student sees only their own applications
drop policy if exists "Applications: students read their own"
  on public.applications;
create policy "Applications: students read their own"
  on public.applications for select to authenticated
  using (student_id = (select auth.uid()));

-- 6b) the owner sees only applications to their own listings
drop policy if exists "Applications: owners read their listings' applications"
  on public.applications;
create policy "Applications: owners read their listings' applications"
  on public.applications for select to authenticated
  using (
    exists (
      select 1 from public.pg_listings l
      where l.id = applications.listing_id
        and l.owner_id = (select auth.uid())
    )
  );

-- 6c) a signed-in SEEKER may apply, once, to a PUBLISHED listing they
--     do not own, always as themselves and always as `pending`
drop policy if exists "Applications: seekers apply for their own account"
  on public.applications;
create policy "Applications: seekers apply for their own account"
  on public.applications for insert to authenticated
  with_check (
    student_id = (select auth.uid())
    and status = 'pending'
    and exists (
      select 1 from public.pg_listings l
      where l.id = applications.listing_id
        and l.status = 'published'
        and l.owner_id <> (select auth.uid())
    )
    and not exists (
      select 1 from public.applications existing
      where existing.listing_id = applications.listing_id
        and existing.student_id = (select auth.uid())
    )
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and coalesce(p.user_type, 'seeker') = 'seeker'
    )
  );

-- 6d) the owner may move an application on their listing between the
--     review statuses (and nothing else)
drop policy if exists "Applications: owners set status on their listings' applications"
  on public.applications;
create policy "Applications: owners set status on their listings' applications"
  on public.applications for update to authenticated
  using (
    exists (
      select 1 from public.pg_listings l
      where l.id = applications.listing_id
        and l.owner_id = (select auth.uid())
    )
  )
  with_check (
    exists (
      select 1 from public.pg_listings l
      where l.id = applications.listing_id
        and l.owner_id = (select auth.uid())
    )
    and status in ('contacted', 'visit_scheduled', 'accepted',
                   'allocated', 'rejected')
  );

-- 6e) a student may withdraw only while their own row is `pending`
drop policy if exists "Applications: students withdraw their pending application"
  on public.applications;
create policy "Applications: students withdraw their pending application"
  on public.applications for update to authenticated
  using (
    student_id = (select auth.uid()) and status = 'pending'
  )
  with_check (
    student_id = (select auth.uid()) and status = 'withdrawn'
  );

-- (No DELETE policy exists: applications are never deleted through the API.)

-- ------------------------------------------------------------
-- 7) Owner reads the APPLICANT's profile (name, contact, education)
--    only for students who applied to the owner's own listings.
-- ------------------------------------------------------------
drop policy if exists "Profiles: owners read applicants to their listings"
  on public.profiles;
create policy "Profiles: owners read applicants to their listings"
  on public.profiles for select to authenticated
  using (
    id in (
      select a.student_id
      from public.applications a
      join public.pg_listings l on l.id = a.listing_id
      where l.owner_id = (select auth.uid())
        and a.student_id is not null
    )
  );

-- ------------------------------------------------------------
-- 8) Owner contact for the ACCEPTED applicant only.
--    Returns the owner's existing `profiles.phone` (and name) —
--    no new column, no public exposure, no row for anyone else.
-- ------------------------------------------------------------
create or replace function public.application_owner_contact(p_application_id uuid)
returns table (owner_name text, owner_phone text)
language sql
stable
security definer
set search_path = public
as $$
  select pr.full_name, pr.phone
  from public.applications a
  join public.pg_listings l on l.id = a.listing_id
  join public.profiles   pr on pr.id = l.owner_id
  where a.id = p_application_id
    and a.status in ('accepted', 'allocated')
    and (
      a.student_id = (select auth.uid())
      or l.owner_id = (select auth.uid())
    );
$$;

revoke execute on function public.application_owner_contact(uuid) from public, anon;
grant  execute on function public.application_owner_contact(uuid) to authenticated;

-- ------------------------------------------------------------
-- 9) updated_at / decided_at maintenance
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
-- 10) Report what is now in place (read-only)
-- ------------------------------------------------------------
select 'policies' as kind, policyname as name, cmd
from pg_policies
where schemaname = 'public' and tablename in ('applications', 'profiles')
order by tablename, policyname;

select 'grants' as kind, grantee, privilege_type, column_name
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'applications'
  and grantee in ('anon', 'authenticated')
order by grantee, privilege_type, column_name;

select 'columns' as kind, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'applications'
order by ordinal_position;
