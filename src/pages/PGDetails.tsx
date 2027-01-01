import { useEffect, useMemo, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import {
  ArrowLeft, MapPin, Check, Utensils, BedDouble, Wifi, Users,
  ChevronRight, RefreshCw, ShowerHead,
} from 'lucide-react'
import {
  fetchPublishedListing, fetchRoomsFor, signPhotos, toDisplay, coverPhoto,
} from '../lib/listingData'
import type { ListingRow, ListingRoomRow } from '../lib/listingData'
import type { PG } from '../types'

type LoadState =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'missing' }
  | { phase: 'ready'; row: ListingRow; rooms: ListingRoomRow[] }

const AMENITY_ICONS: Record<string, typeof Wifi> = {
  'wi-fi': Wifi, wifi: Wifi, internet: Wifi,
  'housekeeping': ShowerHead, cleaning: ShowerHead,
  'meals': Utensils, food: Utensils, 'food available': Utensils,
  'laundry': ShowerHead, 'washing machine': ShowerHead,
  'study desk': BedDouble, bed: BedDouble, 'ac': Users, 'power backup': Users,
}

function amenityIcon(label: string): typeof Check {
  return AMENITY_ICONS[label.trim().toLowerCase()] ?? Check
}

export default function PGDetails() {
  const { id } = useParams()
  const [state, setState] = useState<LoadState>({ phase: 'loading' })
  const [photoIndex, setPhotoIndex] = useState(0)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    setState({ phase: 'loading' })
    setPhotoIndex(0)

    async function load() {
      try {
        const row = await fetchPublishedListing(id ?? '')
        if (cancelled) return
        if (!row) { setState({ phase: 'missing' }); return }

        const rooms = row.rooms?.length ? row.rooms : await fetchRoomsFor(row.id)
        if (cancelled) return
        setState({ phase: 'ready', row, rooms })
      } catch (err) {
        if (cancelled) return
        setState({
          phase: 'error',
          message: err instanceof Error ? err.message : 'We could not load this property.',
        })
      }
    }

    void load()
    return () => { cancelled = true }
  }, [id, reloadKey])

  // Signed photo URLs for the loaded row.
  const [signed, setSigned] = useState<Record<string, string>>({})
  useEffect(() => {
    let cancelled = false
    if (state.phase !== 'ready') { setSigned({}); return }
    void signPhotos(state.row.photos ?? []).then((urls) => {
      if (!cancelled) setSigned(urls)
    })
    return () => { cancelled = true }
  }, [state])

  if (state.phase === 'loading') {
    return (
      <div className="stack-lg" aria-busy="true" aria-label="Loading property">
        <div className="skeleton sk-cover" />
        <div className="skeleton sk-line wide" />
        <div className="skeleton sk-line" />
        <div className="skeleton sk-line short" />
      </div>
    )
  }

  if (state.phase === 'error') {
    return (
      <div className="stack-lg">
        <Link to="/find" className="back-link"><ArrowLeft size={16} /> Back to listings</Link>
        <div className="profile-alert error">
          <b>{state.message}</b>
          <p>The property could not be loaded right now.</p>
          <button
            className="button button-outline"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            <RefreshCw size={15} /> Try again
          </button>
        </div>
      </div>
    )
  }

  if (state.phase === 'missing') {
    return (
      <div className="empty-state">
        <b>This property is not available.</b>
        <p className="muted">It may have been unpublished or removed by its owner.</p>
        <Link to="/find" className="button button-outline">Back to listings</Link>
      </div>
    )
  }

  const { row, rooms } = state
  const pg: PG = toDisplay(row, rooms)
  const photos = (row.photos ?? [])
    .map((path) => ({ path, url: signed[path] }))
    .filter((photo): photo is { path: string; url: string } => Boolean(photo.url))
  const cover = coverPhoto(row, signed)
  const activePhoto = photos[photoIndex]?.url ?? cover
  const roomCount = rooms.length
  const availableBeds = pg.availableBeds

  // Only rendered when the database actually carries owner contact details.
  const ownerContact = extractContact(row)

  return (
    <div className="stack-lg">
      <Link to="/find" className="back-link"><ArrowLeft size={16} /> Back to listings</Link>

      <div className="details-layout">
        <div className="details-main">
          {activePhoto ? (
            <img className="details-cover" src={activePhoto} alt={pg.name} />
          ) : (
            <div className="details-cover pg-card-noimage" aria-hidden="true"><MapPin size={30} /></div>
          )}

          {photos.length > 1 && (
            <div className="photo-thumbs" role="tablist" aria-label="Property photos">
              {photos.map((photo, index) => (
                <button
                  key={photo.path}
                  type="button"
                  role="tab"
                  aria-selected={index === photoIndex}
                  className={index === photoIndex ? 'photo-thumb active' : 'photo-thumb'}
                  onClick={() => setPhotoIndex(index)}
                >
                  <img src={photo.url} alt={`Photo ${index + 1} of ${pg.name}`} />
                </button>
              ))}
            </div>
          )}

          <div className="detail-title">
            <div>
              <div className="card-tags">
                <span>{pg.gender}</span>
                {pg.food && <span><Utensils size={12} /> Meals included</span>}
                <span>{pg.roomType}</span>
              </div>
              <h1>{pg.name}</h1>
              <p className="muted"><MapPin size={16} /> {pg.area}, {pg.city}</p>
            </div>
          </div>

          {pg.description && <p>{pg.description}</p>}

          <section className="panel">
            <h2>Facilities & amenities</h2>
            {pg.amenities.length > 0 ? (
              <div className="amenity-grid">
                {pg.amenities.map((amenity) => {
                  const Icon = amenityIcon(amenity)
                  return <div key={amenity}><Icon size={17} /> {amenity}</div>
                })}
              </div>
            ) : (
              <p className="muted">The owner has not listed amenities for this property yet.</p>
            )}
          </section>

          <section className="panel">
            <h2>Rooms & beds</h2>
            {rooms.length > 0 ? (
              <div className="rooms-table">
                <div className="rooms-table-row head">
                  <span>Room</span><span>Type</span><span>Beds</span><span>Available</span><span>Rent</span>
                </div>
                {rooms.map((room) => (
                  <div className="rooms-table-row" key={room.id}>
                    <span>{room.room_name || '—'}</span>
                    <span>{room.room_type || '—'}</span>
                    <span>{room.total_beds ?? 0}</span>
                    <span>{room.available_beds ?? 0}</span>
                    <span>{Number(room.monthly_rent ?? 0) > 0 ? `₹${Number(room.monthly_rent).toLocaleString('en-IN')}` : '—'}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted">Room details have not been added for this property yet.</p>
            )}
          </section>
        </div>

        <aside className="booking-card">
          <div className="price-line">
            <div>
              <b>{pg.rent > 0 ? `₹${pg.rent.toLocaleString('en-IN')}` : 'Rent not set'}</b>
              <small>/ month{pg.rent <= 0 ? '' : ' onwards'}</small>
            </div>
            <span>Deposit {pg.deposit > 0 ? `₹${pg.deposit.toLocaleString('en-IN')}` : 'not set'}</span>
          </div>

          <div className="info-grid">
            <div><BedDouble size={18} /><span><b>{availableBeds}</b><small>beds available</small></span></div>
            <div><Users size={18} /><span><b>{roomCount}</b><small>{roomCount === 1 ? 'room' : 'rooms'}</small></span></div>
            <div><Utensils size={18} /><span><b>{pg.food ? 'Meals' : 'No meals'}</b><small>food availability</small></span></div>
            <div><Check size={18} /><span><b>{pg.gender}</b><small>gender preference</small></span></div>
          </div>

          {ownerContact ? (
            <a className="button button-primary" href={ownerContact.href}>
              {ownerContact.label} <ChevronRight size={16} />
            </a>
          ) : (
            <p className="muted contact-note">
              Contact details for this property have not been shared by the owner yet.
            </p>
          )}

          <p className="muted fine-print">Listing ID {row.id.slice(0, 8)} · data loaded live from StayNest.</p>
        </aside>
      </div>
    </div>
  )
}

/** Reads owner contact details only if the row actually has them. */
function extractContact(row: ListingRow): { label: string; href: string } | null {
  const record = row as ListingRow & { phone?: string | null; contact_phone?: string | null; email?: string | null; owner_email?: string | null }
  const phone = (record.contact_phone || record.phone || '').trim()
  if (phone) return { label: `Call ${phone}`, href: `tel:${phone.replace(/\s+/g, '')}` }
  const email = (record.owner_email || record.email || '').trim()
  if (email) return { label: 'Email owner', href: `mailto:${email}` }
  return null
}
