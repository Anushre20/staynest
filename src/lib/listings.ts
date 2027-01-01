/** Row shape of the existing `pg_listings` table. */
export type ListingStatus = 'draft' | 'published' | 'paused'

export type Listing = {
  id: string
  owner_id: string
  name: string
  description: string | null
  property_type?: string | null
  city: string | null
  area: string | null
  address: string | null
  monthly_rent: number | null
  security_deposit: number | null
  gender_preference: string | null
  food_available: boolean | null
  amenities: string[] | null
  photos: string[] | null
  status: ListingStatus
  created_at: string
}

/** Row shape of the existing `rooms` table. */
export type Room = {
  id: string
  listing_id: string
  room_name: string
  room_type: string
  total_beds: number
  available_beds: number
  monthly_rent: number | null
  created_at: string
}

/** A listing joined with its rooms, as shown on the dashboard. */
export type ListingWithRooms = Listing & { rooms: Room[] }

/** Everything needed to render photo previews. */
export type PhotoRefs = { path: string; url: string }[]

// ============================================================
// Data layer — all listing access for the owner workspace.
// `owner_id` is NEVER read from a form: createListing() takes the
// id from the authenticated session (RLS re-checks it server side).
// ============================================================

import { supabase } from './supabase'

/** Raw fields carried by a PostgREST / storage error. */
type RawError = { message?: string; code?: string; details?: string; hint?: string }

/**
 * Prints the ORIGINAL Supabase error, untouched, with the operation that
 * triggered it — message, code, details and hint. Nothing is translated
 * here so the real database diagnosis is always visible in the console.
 */
export function logSupabaseError(operation: string, err: unknown): void {
  const e = (err ?? {}) as RawError
  console.error(`[StayNest] Supabase operation failed: ${operation}`, {
    message: e.message ?? null,
    code: e.code ?? null,
    details: e.details ?? null,
    hint: e.hint ?? null,
  })
}

/**
 * Turns a raw PostgREST/supabase error into something a person can read.
 * NOTE: permission errors (42501) are deliberately NOT translated — the
 * original message is what tells the owner what is actually wrong.
 */
export function friendlyError(err: unknown, fallback: string): string {
  const anyErr = err as RawError | null
  if (!anyErr) return fallback
  const code = anyErr.code
  const map: Record<string, string> = {
    PGRST116: 'We couldn\'t find that record. It may have been deleted by someone else.',
    PGRST201: 'The server could not save this record.',
    '23505': 'That record already exists.',
    '23503': 'This change would affect related records, so it was not saved.',
    '22P02': 'The server rejected a value. Please check the form and try again.',
  }
  if (code && map[code]) return map[code]
  if (code === 'PGRST301' || /jwt|token/i.test(anyErr.message ?? '')) {
    return 'Your session has expired. Please sign in again.'
  }
  return anyErr.message || fallback
}

/** All listings owned by the signed-in user, newest first, with their rooms. */
export async function fetchOwnerListings(ownerId: string): Promise<ListingWithRooms[]> {
  const { data, error } = await supabase
    .from('pg_listings')
    .select('*, rooms(*)')
    .eq('owner_id', ownerId)
    .order('created_at', { ascending: false })

  if (error) throw error
  const rows = (data ?? []) as unknown as Array<Listing & { rooms: Room[] | null }>
  return rows.map((row) => ({ ...row, rooms: row.rooms ?? [] }))
}

/**
 * Inserts the listing. `ownerId` MUST come from the session —
 * the form never provides it (see OwnerListingForm).
 */
export async function createListing(
  ownerId: string,
  input: ListingInput
): Promise<{ listing: Listing | null; error: string | null }> {
  const payload = buildListingPayload(ownerId, input)
  const { data, error } = await supabase
    .from('pg_listings')
    .insert(payload)
    .select('id')
    .single()

  if (error || !data) {
    logSupabaseError('INSERT pg_listings (createListing)', error ?? new Error('no row returned'))
    return { listing: null, error: friendlyError(error, 'Could not save the property.') }
  }
  const listingId = (data as { id: string }).id
  const roomError = await saveRooms(listingId, input.rooms)
  if (roomError) {
    // The listing exists but its rooms failed: clean up so the owner
    // never sees a half-saved property.
    const { error: rollbackError } = await supabase.from('pg_listings').delete().eq('id', listingId)
    if (rollbackError) logSupabaseError('DELETE pg_listings (rollback after room failure)', rollbackError)
    return { listing: null, error: roomError }
  }
  return { listing: { ...payload, id: listingId, created_at: '' } as unknown as Listing, error: null }
}

/** Replaces the editable fields (and rooms) of an existing listing. */
export async function updateListing(
  listingId: string,
  input: ListingInput
): Promise<string | null> {
  const { error } = await supabase
    .from('pg_listings')
    .update(buildListingPayload(null, input))
    .eq('id', listingId)

  if (error) {
    logSupabaseError('UPDATE pg_listings (updateListing)', error)
    return friendlyError(error, 'Could not update the property.')
  }
  return saveRooms(listingId, input.rooms)
}

/** Publish / pause / delete — owner_id is enforced by RLS, never sent. */
export async function setListingStatus(
  listingId: string,
  status: ListingStatus
): Promise<string | null> {
  const { error } = await supabase
    .from('pg_listings')
    .update({ status })
    .eq('id', listingId)
  return error ? friendlyError(error, 'Could not change the listing status.') : null
}

export async function deleteListing(listingId: string): Promise<string | null> {
  const { error } = await supabase.from('pg_listings').delete().eq('id', listingId)
  return error ? friendlyError(error, 'Could not delete the property.') : null
}

// ------------------------------------------------------------
// Rooms: created fresh on every save (ids are managed by the DB)
// ------------------------------------------------------------
async function saveRooms(listingId: string, rooms: RoomInput[]): Promise<string | null> {
  const { error: clearError } = await supabase.from('rooms').delete().eq('listing_id', listingId)
  if (clearError) {
    logSupabaseError('DELETE rooms (clear before save)', clearError)
    return friendlyError(clearError, 'Could not save the rooms.')
  }

  if (rooms.length === 0) return null
  const { error } = await supabase.from('rooms').insert(
    rooms.map((room) => ({
      listing_id: listingId,
      room_name: room.roomName,
      room_type: room.roomType,
      total_beds: room.totalBeds,
      available_beds: room.availableBeds,
      monthly_rent: room.monthlyRent,
    }))
  )
  if (error) {
    logSupabaseError('INSERT rooms (saveRooms)', error)
    return friendlyError(error, 'Could not save the rooms.')
  }
  return null
}

// ------------------------------------------------------------
// Shape helpers (shared by create/update so payloads never drift)
// ------------------------------------------------------------
export type RoomInput = {
  roomName: string
  roomType: string
  totalBeds: number
  availableBeds: number
  monthlyRent: number
}

export type ListingInput = {
  name: string
  description: string
  propertyType: string
  address: string
  city: string
  area: string
  monthlyRent: number
  securityDeposit: number
  foodAvailable: boolean
  genderPreference: string
  amenities: string[]
  photos: string[]
  rooms: RoomInput[]
}

function buildListingPayload(ownerId: string | null, input: ListingInput): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: input.name,
    description: input.description,
    property_type: input.propertyType,
    address: input.address,
    city: input.city,
    area: input.area,
    monthly_rent: input.monthlyRent,
    security_deposit: input.securityDeposit,
    food_available: input.foodAvailable,
    gender_preference: input.genderPreference,
    amenities: input.amenities,
    photos: input.photos,
  }
  // Only ever set on create, and only from the authenticated session.
  if (ownerId) payload.owner_id = ownerId
  return payload
}

// ------------------------------------------------------------
// Photos: uploaded to the PRIVATE `pg-images` bucket at
// {owner_id}/{listing_id}/{file}; previews use short-lived
// signed URLs because the bucket is not public.
// ------------------------------------------------------------
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024 // 5 MB, matches the bucket limit
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

export function validatePhoto(file: File): string | null {
  if (!PHOTO_TYPES.includes(file.type)) return `"${file.name}" is not a supported image (JPEG, PNG, WebP or GIF).`
  if (file.size > PHOTO_MAX_BYTES) return `"${file.name}" is larger than 5 MB.`
  return null
}

export async function uploadPhoto(ownerId: string, listingId: string, file: File): Promise<string> {
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  const path = `${ownerId}/${listingId}/${unique}`

  const { error } = await supabase.storage.from('pg-images').upload(path, file, {
    cacheControl: '3600',
    upsert: false,
    contentType: file.type,
  })
  if (error) {
    logSupabaseError(`STORAGE upload pg-images (${path})`, error)
    throw new Error(friendlyError(error, `Could not upload "${file.name}".`))
  }
  return path
}

export async function removePhotos(paths: string[]): Promise<string | null> {
  if (paths.length === 0) return null
  const { error } = await supabase.storage.from('pg-images').remove(paths)
  if (error) {
    logSupabaseError('STORAGE remove pg-images', error)
    return friendlyError(error, 'Could not remove an image.')
  }
  return null
}

/** Signed URLs for a set of stored paths (bucket is private). */
export async function signPhotos(paths: string[]): Promise<PhotoRefs> {
  if (paths.length === 0) return []
  const { data, error } = await supabase.storage.from('pg-images').createSignedUrls(paths, 3600)
  if (error) {
    console.warn('Unable to create signed photo URLs:', error.message)
    return paths.map((path) => ({ path, url: '' }))
  }
  return paths.map((path, i) => ({ path, url: data?.[i]?.signedUrl ?? '' }))
}
