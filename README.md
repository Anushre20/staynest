# StayNest — PG Discovery & Resident Management

Starter frontend for a PG/hostel discovery and resident-management web application.

## Current scope
- Landing page with Find a PG and I'm Living in a PG entry paths
- Accommodation discovery with search, filters, listing cards and detail view
- Demo student application tracking
- Resident dashboard: laundry slots, food updates, maintenance, lost & found, kitchen and vacancies
- Owner dashboard: residents, applications, laundry schedule, food announcements, maintenance and vacancy controls
- **Authentication (Supabase):** signup with account intent, email confirmation, password login, email OTP code login, magic links, logout, session restore, AuthContext, and protected seeker/owner dashboards
- Mock data only for listings and dashboards; Supabase data connected for auth and profiles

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

## Testing the auth flow
```bash
npm install
npm run dev
```
1. **Signup:** open `/signup`, fill the form and pick an intent — confirm via the emailed link (or the 6-digit code) to activate the account.
2. **Login:** `/login` with email + password, or use "Email me a code" / "Send magic link".
3. **Protected routes:** sign out and visit `/student`, `/resident` or `/owner` — each redirects to `/login`.
4. **Roles:** new profiles are seekers and land on `/student`; only profiles with `user_type = 'owner'` can open `/owner`.
5. **Logout:** the Log out button in the top bar clears the session.

Never put a Supabase service-role key in frontend code. Use the anon/publishable key with proper RLS.
