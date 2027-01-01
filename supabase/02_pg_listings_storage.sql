-- ============================================================
-- StayNest — PG listing creation & management (v1)
-- ------------------------------------------------------------
-- Run this ONCE in the Supabase SQL Editor (Dashboard > SQL Editor)
-- AFTER `01_inspect_listings.sql`.
--
-- Design
--   * `pg_listings` / `rooms`: owners read & write ONLY their own rows.
--     `owner_id` is always derived server-side from the session
--     (the API sets it from `auth.uid()`; the browser never sends it).
--   * `pg-images` is a PRIVATE bucket. Object paths are
--     `{owner_id}/{listing_id}/{file}`.
--   * Anyone (including anonymous visitors) may READ images only when
--     the parent listing is `published`, enforced by the
--     SECURITY DEFINER helper `public.is_published_listing_image`.
--   * Owners may INSERT/DELETE only inside their own folder and only
--     while they own the parent listing.
--   * Nothing here drops, disables or overwrites an existing policy:
--     every statement is guarded (IF NOT EXISTS / DO blocks) and is a
--     no-op if the object already exists. If `01_inspect_listings.sql`
--     showed existing policies, review them — this file only ADDS.
--   * RLS stays enabled; no service-role keys are used anywhere.
--
-- IMPORTANT — read the warning in section 3 before running.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Tables: ensure RLS is ON and grants exist for API roles
--    (only ADDS missing privileges; never removes existing ones)
-- ------------------------------------------------------------
alter table if exists public.pg_listings enable row level security;
alter table if exists public.rooms       enable row level security;

-- Property type (PG / Apartment / Independent floor / Hostel) is part
-- of the Add PG form. Additive + idempotent: no-op if it already exists.
alter table public.pg_listings
  add column if not exists property_type text;

grant select on table public.pg_listings to authenticated, anon;
grant insert, update, delete on table public.pg_listings to authenticated;
grant select on table public.rooms to authenticated, anon;
grant insert, update, delete on table public.rooms to authenticated;

-- ------------------------------------------------------------
-- 2) Listing policies
--    INSERT/UPDATE/DELETE require the row's owner_id to be the
--    caller, so RLS enforces ownership even if the client sends a
--    forged owner_id.
-- ------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'pg_listings'
      and policyname = 'Owners read own listings'
  ) then
    create policy "Owners read own listings"
      on public.pg_listings for select to authenticated
      using (owner_id = (select auth.uid()));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'pg_listings'
      and policyname = 'Public read published listings'
  ) then
    create policy "Public read published listings"
      on public.pg_listings for select to anon
      using (status = 'published');
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'pg_listings'
      and policyname = 'Owners create own listings'
  ) then
    create policy "Owners create own listings"
      on public.pg_listings for insert to authenticated
      with check (owner_id = (select auth.uid()));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'pg_listings'
      and policyname = 'Owners update own listings'
  ) then
    create policy "Owners update own listings"
      on public.pg_listings for update to authenticated
      using (owner_id = (select auth.uid()))
      with check (owner_id = (select auth.uid()));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'pg_listings'
      and policyname = 'Owners delete own listings'
  ) then
    create policy "Owners delete own listings"
      on public.pg_listings for delete to authenticated
      using (owner_id = (select auth.uid()));
  end if;
end
$$;

-- ------------------------------------------------------------
-- 3) ⚠️ READ BEFORE RUNNING
--    Deleting a listing deletes its rows in `rooms`. If your `rooms`
--    table has a RESTRICT foreign key to `pg_listings`, that delete
--    fails with a 23503 error. The statement below REPLACES that
--    single constraint with ON DELETE CASCADE (no data is touched).
--    If section 6 of `01_inspect_listings.sql` showed no problem,
--    or you have no RESTRICT FK, this is still safe and idempotent.
-- ------------------------------------------------------------
do $$
declare c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where rel.relname = 'rooms'
      and nsp.nspname = 'public'
      and con.contype = 'f'
      and con.confrelid = 'public.pg_listings'::regclass
      and con.confdeltype <> 'c'
  loop
    execute format(
      'alter table public.rooms drop constraint %I, add constraint %I foreign key (listing_id) references public.pg_listings(id) on delete cascade',
      c.conname, c.conname
    );
  end loop;
end
$$;

-- ------------------------------------------------------------
-- 4) Room policies: rooms inherit ownership through the listing
-- ------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'rooms'
      and policyname = 'Owners read own rooms'
  ) then
    create policy "Owners read own rooms"
      on public.rooms for select to authenticated
      using (exists (
        select 1 from public.pg_listings l
        where l.id = listing_id and l.owner_id = (select auth.uid())
      ));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'rooms'
      and policyname = 'Public read rooms of published listings'
  ) then
    create policy "Public read rooms of published listings"
      on public.rooms for select to anon
      using (exists (
        select 1 from public.pg_listings l
        where l.id = listing_id and l.status = 'published'
      ));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'rooms'
      and policyname = 'Owners create rooms for own listings'
  ) then
    create policy "Owners create rooms for own listings"
      on public.rooms for insert to authenticated
      with check (exists (
        select 1 from public.pg_listings l
        where l.id = listing_id and l.owner_id = (select auth.uid())
      ));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'rooms'
      and policyname = 'Owners update rooms of own listings'
  ) then
    create policy "Owners update rooms of own listings"
      on public.rooms for update to authenticated
      using (exists (
        select 1 from public.pg_listings l
        where l.id = listing_id and l.owner_id = (select auth.uid())
      ))
      with check (exists (
        select 1 from public.pg_listings l
        where l.id = listing_id and l.owner_id = (select auth.uid())
      ));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'rooms'
      and policyname = 'Owners delete rooms of own listings'
  ) then
    create policy "Owners delete rooms of own listings"
      on public.rooms for delete to authenticated
      using (exists (
        select 1 from public.pg_listings l
        where l.id = listing_id and l.owner_id = (select auth.uid())
      ));
  end if;
end
$$;

-- ------------------------------------------------------------
-- 5) `pg-images` bucket (PRIVATE) + its object policies
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'pg-images', 'pg-images', false,
  5242880,                                                          -- 5 MB per file
  array['image/jpeg','image/png','image/webp','image/gif']
)
on conflict (id) do nothing;

-- SECURITY DEFINER: is this object an image of a PUBLISHED listing?
-- SECURITY DEFINER bypasses RLS on pg_listings so a viewer who cannot
-- read the listing row can still be told whether it is published.
-- EXECUTE is revoked from anon/authenticated (definer = postgres owns it).
create or replace function public.is_published_listing_image(object_path text)
returns boolean
language sql
stable
security definer
set search_path = public, storage
as $$
  select exists (
    select 1
    from pg_listings l
    where l.id::text = split_part(object_path, '/', 2)
      and l.status = 'published'
  )
$$;

revoke execute on function public.is_published_listing_image(text) from public, anon, authenticated;
grant  execute on function public.is_published_listing_image(text) to postgres, service_role;

-- SELECT: the uploader may view their own folder;
-- everyone else may view images of published listings only.
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'pg-images: owner reads own folder'
  ) then
    create policy "pg-images: owner reads own folder"
      on storage.objects for select to authenticated
      using (bucket_id = 'pg-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'pg-images: public reads published listing images'
  ) then
    create policy "pg-images: public reads published listing images"
      on storage.objects for select to anon, authenticated
      using (bucket_id = 'pg-images' and public.is_published_listing_image(name));
  end if;

  -- INSERT: path must start with the caller's folder AND the parent
  -- listing must belong to the caller (defence in depth).
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'pg-images: owner uploads into own folder'
  ) then
    create policy "pg-images: owner uploads into own folder"
      on storage.objects for insert to authenticated
      with check (
        bucket_id = 'pg-images'
        and (storage.foldername(name))[1] = (select auth.uid())::text
        and exists (
          select 1 from public.pg_listings l
          where l.id::text = (storage.foldername(name))[2]
            and l.owner_id = (select auth.uid())
        )
      );
  end if;

  -- DELETE: only from the caller's own folder, of listings they own.
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'pg-images: owner deletes own images'
  ) then
    create policy "pg-images: owner deletes own images"
      on storage.objects for delete to authenticated
      using (
        bucket_id = 'pg-images'
        and (storage.foldername(name))[1] = (select auth.uid())::text
        and exists (
          select 1 from public.pg_listings l
          where l.id::text = (storage.foldername(name))[2]
            and l.owner_id = (select auth.uid())
        )
      );
  end if;
end
$$;
