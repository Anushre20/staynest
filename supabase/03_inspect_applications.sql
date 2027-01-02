-- ============================================================
-- StayNest — Step 1 (READ-ONLY): inspect the applications workflow
-- ------------------------------------------------------------
-- Run this FIRST in the Supabase SQL Editor. It changes nothing.
-- Paste the output back (or keep it handy) before running
-- `04_applications_workflow.sql`.
-- ============================================================

-- 1) Does `applications` exist, and what columns does it already have?
--    (The migration only ADDS the columns it does not find here.)
select column_name, data_type, is_nullable, column_default,
       character_maximum_length
from information_schema.columns
where table_schema = 'public' and table_name = 'applications'
order by ordinal_position;

-- 2) Constraints, keys and check constraints (especially on `status`)
select c.conname,
       c.contype,
       pg_get_constraintdef(c.oid) as definition
from pg_constraint c
where c.conrelid = 'public.applications'::regclass
order by c.contype, c.conname;

-- 3) Row Level Security enabled?
select relname, relrowsecurity
from pg_class
where relnamespace = 'public'::regnamespace
  and relname = 'applications';

-- 4) Current policies (pg_policies shows them whether or not RLS is on).
--    The migration ADDS its own policies and never removes others —
--    review anything unexpected here first.
select tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'applications'
order by policyname;

-- 5) Table privileges for the API roles
select grantee, table_name, privilege_type, column_name
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'applications'
  and grantee in ('anon', 'authenticated', 'service_role')
order by grantee, privilege_type, column_name;

-- 6) How many rows does it already hold, and do they have usable ids?
select count(*) as total_rows,
       count(listing_id) as rows_with_listing_id,
       count(student_id) as rows_with_student_id
from public.applications;

-- 7) First few existing rows (so the migration's shape can be checked
--    against real data before anything is changed)
select * from public.applications limit 5;

-- 8) Columns the workflow reads from `profiles` (contact + role)
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'profiles'
  and column_name in ('id', 'full_name', 'phone', 'email',
                      'user_type', 'education', 'college', 'city',
                      'move_in_date')
order by ordinal_position;

-- 9) Is there already a foreign key from applications to pg_listings?
select c.conname, pg_get_constraintdef(c.oid) as definition
from pg_constraint c
where c.conrelid = 'public.applications'::regclass
  and c.contype = 'f';

-- 10) Published listings (what a student can apply to right now)
select id, name, city, area, status, owner_id
from public.pg_listings
order by created_at desc;
