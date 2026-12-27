# StayNest — PG Discovery & Resident Management

Starter frontend for a PG/hostel discovery and resident-management web application.

## Current scope
- Landing page with Find a PG and I'm Living in a PG entry paths
- Accommodation discovery with search, filters, listing cards and detail view
- Demo student application tracking
- Resident dashboard: laundry slots, food updates, maintenance, lost & found, kitchen and vacancies
- Owner dashboard: residents, applications, laundry schedule, food announcements, maintenance and vacancy controls
- Mock data only; authentication and Supabase are intentionally not connected yet

## Run locally
```bash
npm install
npm run dev
```

## Next
1. Create a Supabase project.
2. Set up Auth, core tables, relationships and RLS.
3. Add Supabase client and environment variables.
4. Replace mock data feature-by-feature.

Never put a Supabase service-role key in frontend code. Use the anon/publishable key with proper RLS.
