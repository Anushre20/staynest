import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useParams, Link } from 'react-router-dom'
import {
  ArrowLeft, MapPin, Check, Utensils, BedDouble, Wifi, Users,
  ChevronRight, RefreshCw, ShowerHead, Send, CheckCircle2, CircleAlert,
} from 'lucide-react'
import {
  fetchPublishedListing, fetchRoomsFor, signPhotos, toDisplay, coverPhoto,
} from '../lib/listingData'
import type { ListingRow, ListingRoomRow } from '../lib/listingData'
import {
  findExistingApplication, submitApplication,
  STATUS_CLASS, STATUS_LABEL, ownerResponse,
} from '../lib/applications'
import type { ApplicationRow } from '../lib/applications'
import { useAuth } from '../context/AuthContext'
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

  // ---- apply flow (hooks run before any early return) ----
  const { session, user, profile } = useAuth()
  const [myApplication, setMyApplication] = useState<ApplicationRow | null>(null)
  const [applyChecked, setApplyChecked] = useState(false)
  const [applyFormOpen, setApplyFormOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [justApplied, setJustApplied] = useState(false)
  const [applyForm, setApplyForm] = useState({ name: '', phone: '', moveIn: '', message: '' })
  const [applyErrors, setApplyErrors] = useState<Record<string, string>>({})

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

  // Does this student already have an application for this listing?
  useEffect(() => {
    let cancelled = false
    if (state.phase !== 'ready' || !user) {
      setMyApplication(null)
      setApplyChecked(false)
      return
    }
    setApplyChecked(false)
    findExistingApplication(user.id, state.row.id)
      .then((row) => { if (!cancelled) { setMyApplication(row); setApplyChecked(true) } })
      .catch((err) => {
        console.warn('Unable to check existing application:', err)
        if (!cancelled) setApplyChecked(true)
      })
    return () => { cancelled = true }
  }, [state, user])

  function openApplyForm() {
    const rawMoveIn = String(profile?.move_in_date ?? '')
    setApplyForm({
      name: String(profile?.full_name ?? ''),
      phone: String(profile?.phone ?? ''),
      moveIn: /^\d{4}-\d{2}-\d{2}/.test(rawMoveIn) ? rawMoveIn.slice(0, 10) : '',
      message: '',
    })
    setApplyErrors({})
    setSubmitError(null)
    setJustApplied(false)
    setApplyFormOpen(true)
  }

  async function handleApply(event: FormEvent) {
    event.preventDefault()
    if (submitting || !user) return

    const errors: Record<string, string> = {}
    const name = applyForm.name.trim()
    if (!name) errors.name = 'Please enter your full name.'
    else if (name.length < 2) errors.name = 'Your name should be at least 2 characters.'
    else if (name.length > 80) errors.name = 'Please keep your name under 80 characters.'

    const phone = applyForm.phone.trim()
    const digits = phone.replace(/\D/g, '')
    if (!phone) errors.phone = 'Please enter a contact number.'
    else if (digits.length < 7 || digits.length > 15 || !/^\+?[\d\s\-().]+$/.test(phone)) {
      errors.phone = 'Enter a valid phone number (7–15 digits, optional +).'
    }

    if (!applyForm.moveIn) errors.moveIn = 'Please choose your move-in date.'
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(applyForm.moveIn)) errors.moveIn = 'Please choose a valid date.'

    const message = applyForm.message.trim()
    if (!message) errors.message = 'Please write a short introduction for the owner.'
    else if (message.length < 10) errors.message = 'Please write at least 10 characters.'
    else if (message.length > 1000) errors.message = 'Please keep it under 1000 characters.'

    setApplyErrors(errors)
    if (Object.keys(errors).length > 0) return

    setSubmitting(true)
    setSubmitError(null)
    const result = await submitApplication({
      seekerId: user.id,
      listingId: state.phase === 'ready' ? state.row.id : id ?? '',
      name,
      phone,
      email: user.email ?? null,
      moveInDate: applyForm.moveIn,
      message,
    })
    setSubmitting(false)

    if (result.error) {
      setSubmitError(result.error)
      return
    }
    setMyApplication(result.application)
    setJustApplied(true)
    setApplyFormOpen(false)
  }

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

  // Never expose owner contact from public listing data — the owner's
  // phone is only released through `application_owner_contact`, and only
  // to a student whose application the owner has accepted.
  const isOwnListing = Boolean(user && user.id === row.owner_id)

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

          <div className="apply-box">
            {isOwnListing ? (
              <>
                <p className="muted contact-note">
                  This is your property — applications from students appear in your owner dashboard.
                </p>
                <Link className="button button-outline full" to="/owner">
                  Open owner dashboard <ChevronRight size={16} />
                </Link>
              </>
            ) : !session ? (
              <>
                <p className="muted contact-note">Sign in as a seeker to apply for this property.</p>
                <Link
                  className="button button-primary full"
                  to="/login"
                  state={{ from: `/pg/${row.id}` }}
                >
                  Apply now <ChevronRight size={16} />
                </Link>
              </>
            ) : myApplication ? (
              <div className="apply-status">
                {justApplied && (
                  <div className="profile-alert success" role="status">
                    <CheckCircle2 size={15} />
                    <span>Application submitted — the owner has been notified.</span>
                  </div>
                )}
                <div className="card-tags">
                  <span className={STATUS_CLASS[myApplication.status] ?? 'status'}>
                    {STATUS_LABEL[myApplication.status] ?? myApplication.status}
                  </span>
                  {myApplication.move_in_date && (
                    <span>Move-in {new Date(myApplication.move_in_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                  )}
                </div>
                <p className="muted contact-note">{ownerResponse(myApplication.status)}</p>
                <Link className="button button-outline full" to="/student">
                  View my applications
                </Link>
              </div>
            ) : applyFormOpen ? (
              <form className="apply-form" onSubmit={handleApply} noValidate>
                <h3>Apply for {pg.name}</h3>

                <div className="field">
                  <label htmlFor="apply-name">Full name</label>
                  <input
                    id="apply-name"
                    className={`input${applyErrors.name ? ' invalid' : ''}`}
                    value={applyForm.name}
                    onChange={(e) => setApplyForm((f) => ({ ...f, name: e.target.value }))}
                    maxLength={80}
                    autoComplete="name"
                    disabled={submitting}
                    aria-invalid={Boolean(applyErrors.name)}
                  />
                  {applyErrors.name && <p className="field-error">{applyErrors.name}</p>}
                </div>

                <div className="field">
                  <label htmlFor="apply-phone">Contact number</label>
                  <input
                    id="apply-phone"
                    className={`input${applyErrors.phone ? ' invalid' : ''}`}
                    type="tel"
                    value={applyForm.phone}
                    onChange={(e) => setApplyForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="+91 98765 43210"
                    autoComplete="tel"
                    disabled={submitting}
                    aria-invalid={Boolean(applyErrors.phone)}
                  />
                  {applyErrors.phone && <p className="field-error">{applyErrors.phone}</p>}
                </div>

                <div className="field">
                  <label htmlFor="apply-movein">Move-in date</label>
                  <input
                    id="apply-movein"
                    className={`input${applyErrors.moveIn ? ' invalid' : ''}`}
                    type="date"
                    value={applyForm.moveIn}
                    onChange={(e) => setApplyForm((f) => ({ ...f, moveIn: e.target.value }))}
                    disabled={submitting}
                    aria-invalid={Boolean(applyErrors.moveIn)}
                  />
                  {applyErrors.moveIn && <p className="field-error">{applyErrors.moveIn}</p>}
                </div>

                <div className="field">
                  <label htmlFor="apply-message">Message to the owner</label>
                  <textarea
                    id="apply-message"
                    className={`input${applyErrors.message ? ' invalid' : ''}`}
                    rows={4}
                    value={applyForm.message}
                    onChange={(e) => setApplyForm((f) => ({ ...f, message: e.target.value }))}
                    placeholder="Introduce yourself: your college, why this PG fits you, any questions…"
                    maxLength={1000}
                    disabled={submitting}
                    aria-invalid={Boolean(applyErrors.message)}
                  />
                  {applyErrors.message && <p className="field-error">{applyErrors.message}</p>}
                </div>

                {submitError && (
                  <div className="profile-alert" role="alert">
                    <CircleAlert size={15} />
                    <span>{submitError}</span>
                  </div>
                )}

                <div className="apply-actions">
                  <button className="button button-primary" type="submit" disabled={submitting}>
                    {submitting ? <span className="spinner" aria-hidden="true" /> : <Send size={15} />}
                    {submitting ? 'Submitting…' : 'Submit application'}
                  </button>
                  <button
                    className="button button-outline"
                    type="button"
                    onClick={() => setApplyFormOpen(false)}
                    disabled={submitting}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <>
                <p className="muted contact-note">
                  Interested in this property? Send your details to the owner — they appear only on
                  the owner’s dashboard.
                </p>
                <button
                  className="button button-primary full"
                  onClick={openApplyForm}
                  disabled={!applyChecked}
                >
                  {applyChecked ? <><Send size={15} /> Apply now</> : 'Checking your applications…'}
                </button>
              </>
            )}
          </div>

          <p className="muted fine-print">Listing ID {row.id.slice(0, 8)} · data loaded live from StayNest.</p>
        </aside>
      </div>
    </div>
  )
}

