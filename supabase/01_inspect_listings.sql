-- ============================================================
-- StayNest — Step 1 (READ-ONLY): inspect listings tables & storage
-- ------------------------------------------------------------
-- Run this FIRST in the Supabase SQL Editor. It changes nothing.
-- Paste the output back (or keep it handy) before running
-- `02_pg_listings_storage.sql`.
-- ============================================================

-- 1) Tables exist?
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in ('pg_listings', 'rooms')
order by table_name, ordinal_position;

-- 2) Row Level Security enabled?
select relname, relrowsecurity
from pg_class
where relnamespace = 'public'::regnamespace
  and relname in ('pg_listings', 'rooms');

-- 3) Current policies (pg_policies shows all of them, RLS on or off)
select tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('pg_listings', 'rooms')
order by tablename, policyname;

-- 4) Table privileges for the API roles
select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('pg_listings', 'rooms')
  and grantee in ('anon', 'authenticated', 'service_role')
order by table_name, grantee, privilege_type;

-- 5) Existing storage buckets
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
order by name;

-- 6) Existing policies on storage.objects (any bucket)
select policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;
