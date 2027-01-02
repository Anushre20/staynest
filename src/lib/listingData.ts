import { supabase } from './supabase'
import { friendlyError, logSupabaseError } from './listings'
import type { PG } from '../types'

/**
 * Public (seeker-facing) read layer for published listings.
 *
 * Everything here reads `pg_listings` + `rooms` through the anon role using
 * the RLS policies that only expose rows with `status = 'published'`, and
 * resolves photos to short-lived signed URLs from the private `pg-images`
 * bucket. No demo/fallback rows: failures are reported as errors.
 */

const SIGNED_TTL_SECONDS = 60 * 60 * 24 * 7 // photos are re-signed weekly

// ---------- raw row shapes (what PostgREST returns) ---------------------

export type ListingRoomRow = {
  id: string
  room_name?: string | null
  room_type?: string | null
  total_beds?: number | null
  available_beds?: number | null
  monthly_rent?: number | null
}

export type ListingRow = {
  id: string
  owner_id?: string | null
  name: string
  description?: string | null
  city?: string | null
  area?: string | null
  address?: string | null
  monthly_rent?: number | null
  security_deposit?: number | null
  gender_preference?: string | null
  food_available?: boolean | null
  amenities?: string[] | null
  photos?: string[] | null
  status?: string | null
  created_at?: string | null
  rooms?: ListingRoomRow[] | null
}

// ---------- reads --------------------------------------------------------

/** Every published listing, with its rooms embedded. Throws on failure. */
export async function fetchPublishedListings(): Promise<ListingRow[]> {
  const { data, error } = await supabase
    .from('pg_listings')
    .select('*, rooms(*)')
    .eq('status', 'published')
    .order('created_at', { ascending: false })

  if (error) {
    logSupabaseError('SELECT pg_listings + rooms (public browse)', error)
    throw new Error(friendlyError(error, 'We could not load properties right now.'))
  }
  return (data ?? []) as ListingRow[]
}

/** One published listing by id, rooms embedded. Returns null when it is not published. */
export async function fetchPublishedListing(id: string): Promise<ListingRow | null> {
  const { data, error } = await supabase
    .from('pg_listings')
    .select('*, rooms(*)')
    .eq('id', id)
    .eq('status', 'published')
    .maybeSingle()

  if (error) {
    logSupabaseError(`SELECT pg_listings (public detail ${id})`, error)
    throw new Error(friendlyError(error, 'We could not load this property.'))
  }
  return (data ?? null) as ListingRow | null
}

/** Rooms for a listing (used when a row arrived without its embed). */
export async function fetchRoomsFor(listingId: string): Promise<ListingRoomRow[]> {
  const { data, error } = await supabase
    .from('rooms')
    .select('*')
    .eq('listing_id', listingId)
    .order('room_name', { ascending: true })

  if (error) {
    logSupabaseError(`SELECT rooms (public rooms ${listingId})`, error)
    throw new Error(friendlyError(error, 'We could not load the rooms for this property.'))
  }
  return (data ?? []) as ListingRoomRow[]
}

/**
 * Signs a list of `pg-images` object paths.
 * Returns `{ path: signedUrl }`; paths that fail are simply absent so a
 * single broken photo never breaks the page (the broken state is logged).
 */
export async function signPhotos(paths: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))]
  if (unique.length === 0) return {}

  const { data, error } = await supabase.storage
    .from('pg-images')
    .createSignedUrls(unique, SIGNED_TTL_SECONDS)

  if (error) {
    logSupabaseError('STORAGE createSignedUrls pg-images (public browse)', error)
    return {}
  }

  const map: Record<string, string> = {}
  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl) map[entry.path] = entry.signedUrl
  }
  return map
}

// ---------- display mapping ---------------------------------------------

/** Most common room type in a listing, used as the card/detail room label. */
export function dominantRoomType(rooms: ListingRoomRow[] | null | undefined): string {
  const counts = new Map<string, number>()
  for (const room of rooms ?? []) {
    const type = (room.room_type ?? '').trim()
    if (!type) continue
    counts.set(type, (counts.get(type) ?? 0) + 1)
  }
  let best = ''
  let bestCount = 0
  for (const [type, count] of counts) {
    if (count > bestCount) { best = type; bestCount = count }
  }
  return best
}

/**
 * Maps a database row (+ its rooms) onto the `PG` shape the seeker UI uses.
 * Rent falls back to the lowest room rent, then to 0 when nothing is set;
 * beds are summed from rooms so "available beds" reflects real inventory.
 */
export function toDisplay(row: ListingRow, rooms?: ListingRoomRow[] | null): PG {
  const roomList = rooms ?? row.rooms ?? []
  const roomRents = roomList
    .map((room) => Number(room.monthly_rent ?? 0))
    .filter((rent) => Number.isFinite(rent) && rent > 0)
  const listingRent = Number(row.monthly_rent ?? 0)
  // The property-level rent is the headline price; a room's own rent is the
  // fallback when the listing never recorded one.
  const rent = listingRent > 0 ? listingRent : (roomRents.length > 0 ? Math.min(...roomRents) : 0)

  const availableBeds = roomList.reduce(
    (sum, room) => sum + (Number(room.available_beds ?? 0) || 0),
    0
  )

  const roomType = dominantRoomType(roomList)

  return {
    id: row.id,
    name: row.name,
    area: row.area || row.address || '—',
    city: row.city || '—',
    // No demo distances: only show a distance when the data provides one.
    distance: '',
    rent,
    deposit: Number(row.security_deposit ?? 0) || 0,
    gender: normalizeGender(row.gender_preference),
    roomType: roomType || (roomList.length > 0 ? 'Rooms available' : 'Room details not specified'),
    food: Boolean(row.food_available),
    // No demo verification badge: only the database can decide that.
    verified: false,
    availableBeds,
    image: '',
    amenities: row.amenities ?? [],
    description: row.description?.trim() || '',
  }
}

function normalizeGender(value?: string | null): PG['gender'] {
  const normalized = (value ?? '').trim().toLowerCase()
  if (normalized === 'women' || normalized === 'female') return 'Women'
  if (normalized === 'men' || normalized === 'male') return 'Men'
  if (normalized === 'co-living' || normalized === 'coliving' || normalized === 'any') return 'Co-living'
  return 'Co-living'
}

/** Signed URL for a stored photo path, or null when it is not signed yet. */
export function photoUrl(path: string | null | undefined, signed: Record<string, string>): string | null {
  if (!path) return null
  return signed[path] ?? null
}

/** First photo that has a signed URL, or null (caller shows the empty state). */
export function coverPhoto(row: ListingRow, signed: Record<string, string>): string | null {
  for (const path of row.photos ?? []) {
    const url = photoUrl(path, signed)
    if (url) return url
  }
  return null
}
