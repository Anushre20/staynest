import { supabase } from './supabase'
import { friendlyError, logSupabaseError } from './listings'

/**
 * Applications workflow (student applies → owner reviews).
 *
 * Security lives in the database (see supabase/04_applications_workflow_corrected.sql):
 *   * a student may INSERT only their own row, always as `pending`, once
 *     per listing, and only for a published listing they do not own;
 *   * a student may UPDATE only their own `pending` row, and only to
 *     `withdrawn` (the column grant allows `status` and nothing else);
 *   * an owner may read/update only rows whose listing they own;
 *   * there is no delete policy and no anon access.
 * Contact release: the DB grants SELECT on the workflow columns only —
 * `student_phone` / `student_email` are NOT selectable, so every read
 * below uses an explicit column list (never `select('*')`, which would
 * fail on the missing grant). Applicant contact reaches the owner ONLY
 * through the `application_applicant_contact` RPC after the application
 * is accepted/allocated; owner contact reaches the student only through
 * `application_owner_contact` under the same condition.
 * This file never sends `status` on create, never sends another user's
 * id, and logs the raw Supabase error for every failed operation.
 */

/**
 * Every column an API client is allowed to read from `applications`
 * (mirrors the column-level SELECT grant in the migration). The two
 * contact columns are deliberately absent — see the header note.
 */
export const APPLICATION_SELECT_COLUMNS =
  'id, listing_id, seeker_id, student_name, move_in_date, message, status, created_at, updated_at, decided_at'

export type ApplicationStatus =
  | 'pending'
  | 'contacted'
  | 'visit_scheduled'
  | 'accepted'
  | 'allocated'
  | 'rejected'
  | 'withdrawn'

/** Row shape of the existing `public.applications` table (readable columns). */
export type ApplicationRow = {
  id: string
  listing_id: string
  seeker_id: string
  student_name: string | null
  move_in_date: string | null
  message: string | null
  status: ApplicationStatus | string
  created_at: string
  updated_at?: string | null
  decided_at?: string | null
}

/** Minimal listing info shown next to an application. */
export type ListingBrief = {
  id: string
  name: string
  city: string | null
  area: string | null
  status?: string | null
}

export type ApplicationView = ApplicationRow & { listing: ListingBrief | null }

/**
 * Applicant contact details — ONLY obtainable for an accepted/allocated
 * application via the SECURITY DEFINER RPC `application_applicant_contact`.
 * There is deliberately no profile-based applicant type: RLS cannot hide
 * a single column, so owners never read an applicant's `profiles` row.
 */
export type ApplicantContact = {
  name: string | null
  phone: string | null
  email: string | null
}

// ------------------------------------------------------------
// Status presentation (matches the existing `.status-*` design)
// ------------------------------------------------------------
export const STATUS_LABEL: Record<string, string> = {
  pending: 'Applied',
  contacted: 'Contacted',
  visit_scheduled: 'Visit scheduled',
  accepted: 'Accepted',
  allocated: 'Allocated',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
}

export const STATUS_CLASS: Record<string, string> = {
  pending: 'status',
  contacted: 'status status-contacted',
  visit_scheduled: 'status status-visit-scheduled',
  accepted: 'status status-accepted',
  allocated: 'status status-allocated',
  rejected: 'status status-rejected',
  withdrawn: 'status status-withdrawn',
}

/** Statuses that still count as an active application for the student. */
const ACTIVE_STATUSES = ['pending', 'contacted', 'visit_scheduled', 'accepted', 'allocated']

export function isActiveStatus(status: string): boolean {
  return ACTIVE_STATUSES.includes(status)
}

/** The owner's response, shown to the student as plain language. */
export function ownerResponse(status: string): string {
  switch (status) {
    case 'pending':
      return 'Waiting for the owner to review your application.'
    case 'contacted':
      return 'The owner has reached out about your application.'
    case 'visit_scheduled':
      return 'The owner has scheduled a visit with you.'
    case 'accepted':
      return 'Your application was accepted — the owner’s contact details are now visible.'
    case 'allocated':
      return 'Your spot has been allocated. Contact the owner to complete the move-in.'
    case 'rejected':
      return 'The owner decided not to move forward with this application.'
    case 'withdrawn':
      return 'You withdrew this application.'
    default:
      return ''
  }
}

// ------------------------------------------------------------
// Reads
// ------------------------------------------------------------

/** Listing name/location for a set of ids (RLS decides what is visible). */
export async function fetchListingBriefs(ids: string[]): Promise<Map<string, ListingBrief>> {
  const unique = [...new Set(ids.filter(Boolean))]
  const map = new Map<string, ListingBrief>()
  if (unique.length === 0) return map

  const { data, error } = await supabase
    .from('pg_listings')
    .select('id, name, city, area, status')
    .in('id', unique)

  if (error) {
    logSupabaseError('SELECT pg_listings (application listing briefs)', error)
    return map
  }
  for (const row of (data ?? []) as ListingBrief[]) map.set(row.id, row)
  return map
}

/** The signed-in student's own applications, newest first. */
export async function fetchMyApplications(seekerId: string): Promise<ApplicationView[]> {
  const { data, error } = await supabase
    .from('applications')
    .select(APPLICATION_SELECT_COLUMNS)
    .eq('seeker_id', seekerId)
    .order('created_at', { ascending: false })

  if (error) {
    logSupabaseError('SELECT applications (student dashboard)', error)
    throw new Error(friendlyError(error, 'We could not load your applications.'))
  }
  const rows = (data ?? []) as ApplicationRow[]
  const briefs = await fetchListingBriefs(rows.map((row) => row.listing_id))
  return rows.map((row) => ({ ...row, listing: briefs.get(row.listing_id) ?? null }))
}

/** One existing application by this seeker for this listing (or null). */
export async function findExistingApplication(
  seekerId: string,
  listingId: string,
): Promise<ApplicationRow | null> {
  const { data, error } = await supabase
    .from('applications')
    .select(APPLICATION_SELECT_COLUMNS)
    .eq('seeker_id', seekerId)
    .eq('listing_id', listingId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    logSupabaseError('SELECT applications (existing check)', error)
    throw new Error(friendlyError(error, 'We could not check your applications.'))
  }
  return (data ?? null) as ApplicationRow | null
}

/**
 * Applications for the signed-in owner's listings (RLS returns only
 * those whose listing belongs to the caller — no owner_id is sent).
 */
export async function fetchOwnerApplications(): Promise<ApplicationView[]> {
  const { data, error } = await supabase
    .from('applications')
    .select(APPLICATION_SELECT_COLUMNS)
    .order('created_at', { ascending: false })

  if (error) {
    logSupabaseError('SELECT applications (owner dashboard)', error)
    throw new Error(friendlyError(error, 'We could not load applications for your properties.'))
  }
  const rows = (data ?? []) as ApplicationRow[]
  const briefs = await fetchListingBriefs(rows.map((row) => row.listing_id))
  return rows.map((row) => ({ ...row, listing: briefs.get(row.listing_id) ?? null }))
}

/**
 * The APPLICANT's contact details for ONE application — the owner's
 * view after a decision. Only returns a row when the application is
 * accepted/allocated and the caller is either that student or the
 * listing's owner (enforced by the SECURITY DEFINER function
 * `application_applicant_contact`). Before a decision this resolves
 * to `null`, so the dashboard shows only the safe snapshot columns
 * (student_name, message, move_in_date, status).
 */
export async function fetchApplicantContact(
  applicationId: string,
): Promise<ApplicantContact | null> {
  const { data, error } = await supabase
    .rpc('application_applicant_contact', { p_application_id: applicationId })

  if (error) {
    logSupabaseError(`RPC application_applicant_contact (${applicationId})`, error)
    return null
  }
  const row = Array.isArray(data) ? data[0] : data
  if (!row) return null
  const typed = row as {
    applicant_name?: string | null
    applicant_phone?: string | null
    applicant_email?: string | null
  }
  return {
    name: typed.applicant_name ?? null,
    phone: typed.applicant_phone ?? null,
    email: typed.applicant_email ?? null,
  }
}

/**
 * The owner's contact details for ONE application.
 * Only returns a row when the application is accepted/allocated and the
 * caller is either that student or the listing's owner (enforced by the
 * SECURITY DEFINER function `application_owner_contact`).
 */
export async function fetchOwnerContact(
  applicationId: string,
): Promise<{ name: string | null; phone: string | null } | null> {
  const { data, error } = await supabase
    .rpc('application_owner_contact', { p_application_id: applicationId })

  if (error) {
    logSupabaseError(`RPC application_owner_contact (${applicationId})`, error)
    return null
  }
  const row = Array.isArray(data) ? data[0] : data
  if (!row) return null
  const typed = row as { owner_name?: string | null; owner_phone?: string | null }
  return { name: typed.owner_name ?? null, phone: typed.owner_phone ?? null }
}

// ------------------------------------------------------------
// Writes
// ------------------------------------------------------------

export type SubmitApplicationInput = {
  seekerId: string
  listingId: string
  name: string
  phone: string
  email: string | null
  moveInDate: string
  message: string
}

export type SubmitResult = {
  application: ApplicationRow | null
  error: string | null
  /** True when this seeker already applied to this listing. */
  duplicate?: boolean
}

/**
 * Creates the application. `seekerId` MUST come from the session
 * (the database also re-checks `seeker_id = auth.uid()` via RLS).
 * `status` is deliberately NOT sent — the column grant does not
 * include it, and both the default (`pending`) and the RLS
 * `WITH CHECK` require the row to arrive as `pending`.
 */
export async function submitApplication(
  input: SubmitApplicationInput,
): Promise<SubmitResult> {
  // Fast, friendly duplicate check before hitting the constraint.
  try {
    const existing = await findExistingApplication(input.seekerId, input.listingId)
    if (existing) return { application: existing, error: null, duplicate: true }
  } catch (err) {
    return { application: null, error: err instanceof Error ? err.message : 'Could not submit your application.' }
  }

  const { data, error } = await supabase
    .from('applications')
    .insert({
      listing_id: input.listingId,
      seeker_id: input.seekerId,
      student_name: input.name,
      student_phone: input.phone,
      student_email: input.email,
      move_in_date: input.moveInDate,
      message: input.message,
    })
    .select(APPLICATION_SELECT_COLUMNS)
    .single()

  if (error || !data) {
    logSupabaseError('INSERT applications (submitApplication)', error ?? new Error('no row returned'))
    if (error?.code === '23505') {
      return { application: null, error: null, duplicate: true }
    }
    if (error?.code === '42501') {
      // RLS rejected the insert (already applied, not a seeker, listing
      // unpublished…) — re-check so the person sees the real reason.
      try {
        const existing = await findExistingApplication(input.seekerId, input.listingId)
        if (existing) return { application: existing, error: null, duplicate: true }
      } catch { /* fall through to the server's own message */ }
    }
    return { application: null, error: friendlyError(error, 'Could not submit your application.') }
  }
  return { application: data as ApplicationRow, error: null }
}

/** Student withdraws their own application (RLS allows pending → withdrawn only). */
export async function withdrawApplication(applicationId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('applications')
    .update({ status: 'withdrawn' })
    .eq('id', applicationId)
    .select('id')
    .maybeSingle()

  if (error) {
    logSupabaseError(`UPDATE applications (withdraw ${applicationId})`, error)
    return friendlyError(error, 'We could not withdraw this application.')
  }
  if (!data) {
    return 'We could not withdraw this application — it may have already been reviewed.'
  }
  return null
}

/** Owner moves an application on their own listing to a review status. */
export async function setApplicationStatus(
  applicationId: string,
  status: Exclude<ApplicationStatus, 'pending' | 'withdrawn'>,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('applications')
    .update({ status })
    .eq('id', applicationId)
    .select('id')
    .maybeSingle()

  if (error) {
    logSupabaseError(`UPDATE applications (status=${status} ${applicationId})`, error)
    return friendlyError(error, 'We could not update this application.')
  }
  if (!data) {
    return 'We could not update this application — you can only manage applications to your own properties.'
  }
  return null
}
