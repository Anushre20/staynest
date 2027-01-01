import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, CheckCircle2, ImagePlus, Plus, Trash2, AlertTriangle,
  RefreshCw, Home, BedDouble,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { supabase } from '../../lib/supabase'
import {
  PHOTO_MAX_BYTES, createListing, friendlyError, removePhotos, signPhotos,
  updateListing, uploadPhoto, validatePhoto,
  type Listing, type ListingInput, type PhotoRefs, type RoomInput,
} from '../../lib/listings'

const AMENITIES = [
  'Wi-Fi', 'AC', 'Washing machine', 'Refrigerator', 'Kitchen', 'Parking',
  'Power backup', 'CCTV', 'Attached bathroom', 'Housekeeping', 'Common area',
]
const ROOM_TYPES = ['Single', 'Double', 'Triple', 'Shared']
const PROPERTY_TYPES = ['PG', 'Apartment', 'Independent floor', 'Hostel']
const GENDERS = ['Male', 'Female', 'Any']

type FieldErrors = Record<string, string>

/** A photo the owner has picked: either already stored (path+url) or a
 *  local file waiting to be uploaded when the listing is saved. */
type PhotoItem = { key: string; path: string | null; url: string; file: File | null }

const emptyRoom = (): RoomInput => ({
  roomName: '', roomType: 'Single', totalBeds: 1, availableBeds: 1, monthlyRent: 0,
})

export default function OwnerListingForm() {
  const { id: routeId } = useParams<{ id: string }>()
  const listingId = routeId ?? null
  const isEdit = Boolean(listingId)
  const navigate = useNavigate()
  const { user, profile } = useAuth()
  // owner_id comes ONLY from the authenticated session, never from a field.
  const ownerId = user?.id ?? null

  // ---- listing fields -------------------------------------------------
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [propertyType, setPropertyType] = useState('PG')
  const [address, setAddress] = useState('')
  const [city, setCity] = useState('')
  const [area, setArea] = useState('')
  const [monthlyRent, setMonthlyRent] = useState('')
  const [securityDeposit, setSecurityDeposit] = useState('')
  const [foodAvailable, setFoodAvailable] = useState(true)
  const [genderPreference, setGenderPreference] = useState('Any')
  const [amenities, setAmenities] = useState<string[]>([])
  const [rooms, setRooms] = useState<RoomInput[]>([emptyRoom()])

  const [photos, setPhotos] = useState<PhotoItem[]>([])
  /** Stored photos the owner removed — deleted from Storage only AFTER
   *  the listing update succeeds (never before). */
  const [removedStored, setRemovedStored] = useState<string[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const objectUrls = useRef<string[]>([])

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<{ name: string; status: string } | null>(null)

  // ---- load existing listing (edit mode) -----------------------------
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'missing' | 'error'>(
    isEdit ? 'loading' : 'ready',
  )
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!listingId) return
    setLoadState('loading')
    setLoadError(null)
    try {
      // RLS only returns rows owned by the caller: another owner's
      // listing (or a bogus id) comes back as "missing", not as data.
      const { data, error } = await supabase
        .from('pg_listings')
        .select('*')
        .eq('id', listingId)
        .maybeSingle()
      if (error) throw error
      if (!data) { setLoadState('missing'); return }
      const row = data as Listing
      // Rooms live in their own table — fetch them alongside.
      const { data: roomRows, error: roomError } = await supabase
        .from('rooms')
        .select('*')
        .eq('listing_id', listingId)
        .order('created_at', { ascending: true })
      if (roomError) throw roomError
      const loadedRooms = ((roomRows ?? []) as unknown as Array<{
        room_name: string; room_type: string; total_beds: number;
        available_beds: number; monthly_rent: number | null
      }>).map((r) => ({
        roomName: r.room_name ?? '',
        roomType: r.room_type ?? 'Single',
        totalBeds: r.total_beds ?? 1,
        availableBeds: r.available_beds ?? 0,
        monthlyRent: r.monthly_rent ?? 0,
      }))
      setRooms(loadedRooms.length > 0 ? loadedRooms : [emptyRoom()])
      setName(row.name ?? '')
      setDescription(row.description ?? '')
      setPropertyType(row.property_type || 'PG')
      setAddress(row.address ?? '')
      setCity(row.city ?? '')
      setArea(row.area ?? '')
      setMonthlyRent(row.monthly_rent != null ? String(row.monthly_rent) : '')
      setSecurityDeposit(row.security_deposit != null ? String(row.security_deposit) : '')
      setFoodAvailable(Boolean(row.food_available))
      setGenderPreference(row.gender_preference || 'Any')
      setAmenities(Array.isArray(row.amenities) ? row.amenities : [])
      setPhotos((row.photos ?? []).map((path, i) => ({ key: `saved-${i}`, path, url: '', file: null })))
      setLoadState('ready')
      // Signed previews for stored photos (bucket is private).
      signPhotos(row.photos ?? []).then((refs) => applyUrls(refs))
    } catch (err) {
      console.warn('Unable to load listing:', err)
      setLoadError(friendlyError(err, 'We could not load this property.'))
      setLoadState('error')
    }
  }, [listingId])

  const applyUrls = useCallback((refs: PhotoRefs) => {
    const map = Object.fromEntries(refs.map((r) => [r.path, r.url]))
    setPhotos((prev) => prev.map((p) => (p.path && map[p.path] ? { ...p, url: map[p.path] } : p)))
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => () => { objectUrls.current.forEach((u) => URL.revokeObjectURL(u)) }, [])

  // ---- validation -----------------------------------------------------
  function validate(): FieldErrors {
    const errs: FieldErrors = {}
    if (!name.trim()) errs.name = 'Give the property a name.'
    if (name.trim().length > 120) errs.name = 'Keep the name under 120 characters.'
    if (!address.trim()) errs.address = 'Enter the full address.'
    if (!city.trim()) errs.city = 'Enter the city.'
    if (!area.trim()) errs.area = 'Enter the locality / area.'
    const rent = Number(monthlyRent)
    if (!monthlyRent.trim() || Number.isNaN(rent) || rent <= 0) errs.monthlyRent = 'Enter a valid monthly rent.'
    const deposit = Number(securityDeposit)
    if (securityDeposit.trim() && (Number.isNaN(deposit) || deposit < 0)) errs.securityDeposit = 'Deposit cannot be negative.'

    rooms.forEach((room, i) => {
      if (!room.roomName.trim()) errs[`rooms.${i}.roomName`] = 'Room name is required.'
      if (!(room.totalBeds >= 1)) errs[`rooms.${i}.totalBeds`] = 'At least 1 bed.'
      if (!(room.availableBeds >= 0)) errs[`rooms.${i}.availableBeds`] = 'Cannot be negative.'
      else if (room.availableBeds > room.totalBeds) errs[`rooms.${i}.availableBeds`] = 'Cannot exceed total beds.'
      if (!(room.monthlyRent >= 0)) errs[`rooms.${i}.monthlyRent`] = 'Cannot be negative.'
    })
    return errs
  }

  // ---- photos ---------------------------------------------------------
  function addFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return
    setFormError(null)
    const next: PhotoItem[] = []
    const problems: string[] = []
    Array.from(fileList).forEach((file, i) => {
      const problem = validatePhoto(file)
      if (problem) { problems.push(problem); return }
      const url = URL.createObjectURL(file)
      objectUrls.current.push(url)
      next.push({ key: `new-${Date.now()}-${i}`, path: null, url, file })
    })
    if (problems.length) setFormError(problems.join(' '))
    if (next.length) setPhotos((prev) => [...prev, ...next])
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function removePhoto(key: string) {
    const target = photos.find((p) => p.key === key)
    if (target?.path) {
      // Already stored: remember it and delete only after a successful save.
      setRemovedStored((list) => (list.includes(target.path!) ? list : [...list, target.path!]))
    } else if (target && target.url.startsWith('blob:')) {
      URL.revokeObjectURL(target.url)
    }
    setPhotos((prev) => prev.filter((p) => p.key !== key))
  }

  // ---- rooms ----------------------------------------------------------
  function patchRoom(index: number, patch: Partial<RoomInput>) {
    setRooms((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))
  }

  // ---- save -----------------------------------------------------------
  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!ownerId) {
      setFormError('Your session has expired. Please sign in again.')
      return
    }
    const errs = validate()
    setFieldErrors(errs)
    if (Object.keys(errs).length > 0) {
      setFormError('Please fix the highlighted fields.')
      return
    }

    setBusy(true)
    setFormError(null)

    const input: ListingInput = {
      name: name.trim(),
      description: description.trim(),
      propertyType,
      address: address.trim(),
      city: city.trim(),
      area: area.trim(),
      monthlyRent: Number(monthlyRent),
      securityDeposit: Number(securityDeposit) || 0,
      foodAvailable,
      genderPreference,
      amenities,
      photos: photos.filter((p) => p.path).map((p) => p.path as string),
      rooms: rooms.filter((r) => r.roomName.trim()),
    }

    const newFiles = photos.filter((p) => !p.path && p.file).map((p) => p.file as File)
    const uploaded: string[] = []

    // Owner context for debugging: the session id that becomes owner_id,
    // and the profile role that OwnerRoute required to reach this page.
    console.info('[StayNest] save start', {
      mode: isEdit ? 'edit' : 'create',
      userId: ownerId,
      userType: profile?.user_type ?? null,
      rooms: input.rooms.length,
      newPhotos: newFiles.length,
    })

    try {
      if (isEdit && listingId) {
        // 1) upload new photos into the existing listing's folder
        for (const file of newFiles) uploaded.push(await uploadPhoto(ownerId, listingId, file))
        // 2) update the row with the complete photo list
        const error = await updateListing(listingId, { ...input, photos: [...input.photos, ...uploaded] })
        if (error) throw new Error(error)
        // 3) only now is it safe to delete photos the owner removed
        const cleanup = await removePhotos(removedStored)
        if (cleanup) console.warn('Photo cleanup failed:', cleanup)
        setSaved({ name: input.name, status: 'updated' })
      } else {
        // 1) create the listing first — new photos need its real id folder
        const { listing, error } = await createListing(ownerId, { ...input, photos: [] })
        if (error || !listing) throw new Error(error ?? 'Could not save the property.')
        try {
          // 2) upload photos, then attach them
          for (const file of newFiles) uploaded.push(await uploadPhoto(ownerId, listing.id, file))
          if (uploaded.length) {
            const photoError = await updateListing(listing.id, { ...input, photos: uploaded })
            if (photoError) throw new Error(photoError)
          }
        } catch (inner) {
          // Photos failed after the row was written: remove both the
          // uploads and the row so nothing half-saved remains.
          await removePhotos(uploaded)
          await supabase.from('pg_listings').delete().eq('id', listing.id)
          throw inner
        }
        setSaved({ name: input.name, status: 'created' })
      }
    } catch (err) {
      if (uploaded.length && isEdit) await removePhotos(uploaded)
      console.warn('Save failed:', err)
      setFormError(err instanceof Error ? err.message : friendlyError(err, 'Could not save the property.'))
    } finally {
      setBusy(false)
    }
  }

  const savingLabel = useMemo(() => (isEdit ? 'Saving changes…' : 'Saving property…'), [isEdit])

  // ---- screens --------------------------------------------------------
  if (saved) {
    return (
      <div className="stack-lg">
        <section className="page-intro">
          <p className="eyebrow">{isEdit ? 'PROPERTY UPDATED' : 'PROPERTY CREATED'}</p>
          <h1><span>{saved.name}</span> is saved.</h1>
          <p className="muted">
            {saved.status === 'created'
              ? 'It starts as a draft — publish it from your dashboard whenever you are ready.'
              : 'Your changes are live for everyone who can see this listing.'}
          </p>
        </section>
        <div className="panel saved-panel">
          <CheckCircle2 size={30} className="saved-icon" />
          <div className="saved-actions">
            <Link to="/owner" className="button button-primary"><Home size={15} /> Back to dashboard</Link>
            {!isEdit && (
              <button className="button button-outline" onClick={() => window.location.reload()}>
                <Plus size={15} /> Add another property
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  if (loadState === 'loading') {
    return (
      <div className="empty-state panel">
        <span className="spinner dark spinner-lg" />
        <b>Loading your property…</b>
      </div>
    )
  }

  if (loadState === 'missing') {
    return (
      <div className="stack-lg">
        <div className="empty-state panel">
          <AlertTriangle size={22} />
          <b>Property not found</b>
          <p className="muted">It may have been deleted, or it belongs to another owner.</p>
          <Link to="/owner" className="button button-primary"><ArrowLeft size={15} /> Back to dashboard</Link>
        </div>
      </div>
    )
  }

  return (
    <div className="stack-lg">
      <section className="page-intro">
        <p className="eyebrow">{isEdit ? 'EDIT PROPERTY' : 'ADD NEW PG'}</p>
        <h1>{isEdit ? <>Edit <span>{name || 'your property'}</span>.</> : <>List your <span>property</span>.</>}</h1>
        <p className="muted">Fill in the sections below. You can save as a draft and publish later.</p>
        <Link to="/owner" className="text-link"><ArrowLeft size={14} /> Back to dashboard</Link>
      </section>

      {loadState === 'error' && loadError && (
        <div className="profile-alert" role="alert">
          <AlertTriangle size={15} /> {loadError}
          <button className="button button-outline" onClick={() => void load()}>
            <RefreshCw size={14} /> Retry
          </button>
        </div>
      )}

      <form className="listing-form" onSubmit={onSubmit} noValidate>
        {/* 1 — Property information */}
        <section className="panel form-section">
          <div className="section-head"><div><h2>Property information</h2>
            <p className="muted">What students will see first.</p></div></div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="listing-name">PG / property name *</label>
              <input id="listing-name" className={`input ${fieldErrors.name ? 'invalid' : ''}`}
                value={name} onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Maple House Residency" />
              {fieldErrors.name && <p className="field-error">{fieldErrors.name}</p>}
            </div>
            <div className="field">
              <label htmlFor="listing-type">Property type</label>
              <select id="listing-type" className="input" value={propertyType}
                onChange={(e) => setPropertyType(e.target.value)}>
                {PROPERTY_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div className="field field-full">
              <label htmlFor="listing-description">Description</label>
              <textarea id="listing-description" className="input" rows={4}
                value={description} onChange={(e) => setDescription(e.target.value)}
                placeholder="Tell students about the space, the neighbourhood and house rules." />
            </div>
            <div className="field field-full">
              <label htmlFor="listing-address">Full address *</label>
              <input id="listing-address" className={`input ${fieldErrors.address ? 'invalid' : ''}`}
                value={address} onChange={(e) => setAddress(e.target.value)}
                placeholder="House no., street, landmark" />
              {fieldErrors.address && <p className="field-error">{fieldErrors.address}</p>}
            </div>
            <div className="field">
              <label htmlFor="listing-city">City *</label>
              <input id="listing-city" className={`input ${fieldErrors.city ? 'invalid' : ''}`}
                value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Gurugram" />
              {fieldErrors.city && <p className="field-error">{fieldErrors.city}</p>}
            </div>
            <div className="field">
              <label htmlFor="listing-area">Locality / area *</label>
              <input id="listing-area" className={`input ${fieldErrors.area ? 'invalid' : ''}`}
                value={area} onChange={(e) => setArea(e.target.value)} placeholder="e.g. Sector 14" />
              {fieldErrors.area && <p className="field-error">{fieldErrors.area}</p>}
            </div>
          </div>
        </section>

        {/* 2 — Pricing */}
        <section className="panel form-section">
          <div className="section-head"><div><h2>Pricing</h2>
            <p className="muted">Rent, deposit and what's included.</p></div></div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="listing-rent">Monthly rent (₹) *</label>
              <input id="listing-rent" type="number" min={0} className={`input ${fieldErrors.monthlyRent ? 'invalid' : ''}`}
                value={monthlyRent} onChange={(e) => setMonthlyRent(e.target.value)} placeholder="e.g. 11500" />
              {fieldErrors.monthlyRent && <p className="field-error">{fieldErrors.monthlyRent}</p>}
            </div>
            <div className="field">
              <label htmlFor="listing-deposit">Security deposit (₹)</label>
              <input id="listing-deposit" type="number" min={0} className={`input ${fieldErrors.securityDeposit ? 'invalid' : ''}`}
                value={securityDeposit} onChange={(e) => setSecurityDeposit(e.target.value)} placeholder="e.g. 15000" />
              {fieldErrors.securityDeposit && <p className="field-error">{fieldErrors.securityDeposit}</p>}
            </div>
            <div className="field">
              <label htmlFor="listing-food">Food available</label>
              <select id="listing-food" className="input" value={foodAvailable ? 'yes' : 'no'}
                onChange={(e) => setFoodAvailable(e.target.value === 'yes')}>
                <option value="yes">Yes — meals included</option>
                <option value="no">No — cooking only</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="listing-gender">Gender preference</label>
              <select id="listing-gender" className="input" value={genderPreference}
                onChange={(e) => setGenderPreference(e.target.value)}>
                {GENDERS.map((g) => <option key={g}>{g}</option>)}
              </select>
            </div>
          </div>
        </section>

        {/* 3 — Amenities */}
        <section className="panel form-section">
          <div className="section-head"><div><h2>Amenities</h2>
            <p className="muted">Select everything this property offers.</p></div>
            <span className="count-pill">{amenities.length} selected</span></div>
          <div className="chip-grid">
            {AMENITIES.map((a) => (
              <button type="button" key={a}
                className={`chip ${amenities.includes(a) ? 'chip-active' : ''}`}
                aria-pressed={amenities.includes(a)}
                onClick={() => setAmenities((prev) => prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a])}>
                {a}
              </button>
            ))}
          </div>
        </section>

        {/* 4 — Photos */}
        <section className="panel form-section">
          <div className="section-head"><div><h2>Property photos</h2>
            <p className="muted">JPEG, PNG or WebP · up to {Math.round(PHOTO_MAX_BYTES / 1024 / 1024)} MB each.</p></div>
            <span className="count-pill">{photos.length} photo{photos.length === 1 ? '' : 's'}</span></div>
          <div className="photo-grid">
            {photos.map((photo) => (
              <div className="photo-thumb" key={photo.key}>
                {photo.url ? <img src={photo.url} alt="Property" /> : <div className="photo-pending">Uploading…</div>}
                <button type="button" className="photo-remove" title="Remove photo"
                  onClick={() => removePhoto(photo.key)} disabled={busy}>
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            <button type="button" className="photo-add" onClick={() => fileInputRef.current?.click()} disabled={busy}>
              <ImagePlus size={20} /> Add photos
            </button>
          </div>
          <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif"
            multiple hidden onChange={(e) => addFiles(e.target.files)} />
        </section>

        {/* 5 — Rooms & beds */}
        <section className="panel form-section">
          <div className="section-head"><div><h2>Rooms &amp; beds</h2>
            <p className="muted">Add each room configuration students can book.</p></div>
            <button type="button" className="button button-outline" onClick={() => setRooms((p) => [...p, emptyRoom()])}>
              <Plus size={15} /> Add room
            </button>
          </div>
          {rooms.map((room, i) => (
            <div className="room-row" key={i}>
              <div className="room-index"><BedDouble size={15} /> Room {i + 1}</div>
              <div className="form-grid room-fields">
                <div className="field">
                  <label>Room name / number *</label>
                  <input className={`input ${fieldErrors[`rooms.${i}.roomName`] ? 'invalid' : ''}`}
                    value={room.roomName} placeholder="e.g. 101"
                    onChange={(e) => patchRoom(i, { roomName: e.target.value })} />
                  {fieldErrors[`rooms.${i}.roomName`] && <p className="field-error">{fieldErrors[`rooms.${i}.roomName`]}</p>}
                </div>
                <div className="field">
                  <label>Room type</label>
                  <select className="input" value={room.roomType}
                    onChange={(e) => patchRoom(i, { roomType: e.target.value })}>
                    {ROOM_TYPES.map((t) => <option key={t}>{t}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Total beds *</label>
                  <input type="number" min={1} className={`input ${fieldErrors[`rooms.${i}.totalBeds`] ? 'invalid' : ''}`}
                    value={room.totalBeds}
                    onChange={(e) => patchRoom(i, { totalBeds: Number(e.target.value) })} />
                  {fieldErrors[`rooms.${i}.totalBeds`] && <p className="field-error">{fieldErrors[`rooms.${i}.totalBeds`]}</p>}
                </div>
                <div className="field">
                  <label>Available beds *</label>
                  <input type="number" min={0} className={`input ${fieldErrors[`rooms.${i}.availableBeds`] ? 'invalid' : ''}`}
                    value={room.availableBeds}
                    onChange={(e) => patchRoom(i, { availableBeds: Number(e.target.value) })} />
                  {fieldErrors[`rooms.${i}.availableBeds`] && <p className="field-error">{fieldErrors[`rooms.${i}.availableBeds`]}</p>}
                </div>
                <div className="field">
                  <label>Monthly rent (₹) *</label>
                  <input type="number" min={0} className={`input ${fieldErrors[`rooms.${i}.monthlyRent`] ? 'invalid' : ''}`}
                    value={room.monthlyRent}
                    onChange={(e) => patchRoom(i, { monthlyRent: Number(e.target.value) })} />
                  {fieldErrors[`rooms.${i}.monthlyRent`] && <p className="field-error">{fieldErrors[`rooms.${i}.monthlyRent`]}</p>}
                </div>
                <div className="field room-remove-field">
                  <label>&nbsp;</label>
                  <button type="button" className="button button-outline"
                    disabled={rooms.length === 1 || busy}
                    onClick={() => setRooms((prev) => prev.filter((_, idx) => idx !== i))}>
                    <Trash2 size={14} /> Remove
                  </button>
                </div>
              </div>
            </div>
          ))}
        </section>

        {formError && (
          <div className="profile-alert" role="alert"><AlertTriangle size={15} /> {formError}</div>
        )}

        <div className="form-footer">
          <Link to="/owner" className="button button-outline">Cancel</Link>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? <span className="spinner" /> : <CheckCircle2 size={16} />}
            {busy ? savingLabel : (isEdit ? 'Save changes' : 'Save property')}
          </button>
        </div>
      </form>
    </div>
  )
}
