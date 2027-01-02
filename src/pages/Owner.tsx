import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Plus, BedDouble, Building2, FileEdit, Trash2, Globe, PauseCircle,
  RefreshCw, MapPin, DoorOpen, AlertTriangle, Inbox,
  MessageSquare, CalendarDays, Phone, Mail, PhoneCall, CalendarCheck,
  Check, X, CircleAlert,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import {
  deleteListing,
  fetchOwnerListings,
  friendlyError,
  setListingStatus,
  signPhotos,
  type ListingStatus,
  type ListingWithRooms,
} from '../lib/listings'
import {
  fetchOwnerApplications, setApplicationStatus, fetchApplicantContact,
  STATUS_CLASS, STATUS_LABEL,
} from '../lib/applications'
import type { ApplicationView, ApplicantContact } from '../lib/applications'

const statusLabel: Record<ListingStatus, string> = {
  draft: 'Draft',
  published: 'Published',
  paused: 'Paused',
}
const statusClass: Record<ListingStatus, string> = {
  draft: 'status',
  published: 'status status-allocated',
  paused: 'status status-visit-scheduled',
}

export default function Owner() {
  const { profile, user } = useAuth()
  const ownerId = user?.id ?? null

  const ownerName = String(profile?.full_name || profile?.name || '').trim()
  const firstName = ownerName.split(/\s+/)[0] || 'there'

  const [listings, setListings] = useState<ListingWithRooms[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [previews, setPreviews] = useState<Record<string, string>>({})
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  // ---- Applications to this owner's listings (RLS scopes the rows) ----
  const [apps, setApps] = useState<ApplicationView[]>([])
  const [appsLoading, setAppsLoading] = useState(true)
  const [appsError, setAppsError] = useState<string | null>(null)
  const [busyAppId, setBusyAppId] = useState<string | null>(null)
  const [appActionError, setAppActionError] = useState<string | null>(null)
  // Applicant contact (phone/email) is released by the database ONLY
  // for accepted/allocated applications, via the SECURITY DEFINER RPC
  // `application_applicant_contact`. Pre-decision rows show the safe
  // snapshot columns only (name, message, move-in, status).
  const [applicantContacts, setApplicantContacts] = useState<Record<string, ApplicantContact>>({})

  const loadApplications = useCallback(async () => {
    setAppsLoading(true)
    setAppsError(null)
    try {
      const rows = await fetchOwnerApplications()
      setApps(rows)
      const decided = rows.filter(
        (row) => row.status === 'accepted' || row.status === 'allocated',
      )
      const contacts = await Promise.all(
        decided.map(async (row) => [row.id, await fetchApplicantContact(row.id)] as const),
      )
      setApplicantContacts(
        Object.fromEntries(
          contacts
            .filter((entry): entry is readonly [string, ApplicantContact] => entry[1] !== null)
            .map(([id, contact]) => [id, contact]),
        ),
      )
    } catch (err) {
      setAppsError(err instanceof Error ? err.message : 'We could not load applications.')
    } finally {
      setAppsLoading(false)
    }
  }, [])

  useEffect(() => { void loadApplications() }, [loadApplications])

  async function runAppAction(app: ApplicationView, status: 'contacted' | 'visit_scheduled' | 'accepted' | 'rejected') {
    setBusyAppId(app.id)
    setAppActionError(null)
    const error = await setApplicationStatus(app.id, status)
    setBusyAppId(null)
    if (error) {
      setAppActionError(error)
      return
    }
    await loadApplications()
  }

  const load = useCallback(async () => {
    if (!ownerId) return
    setLoading(true)
    setLoadError(null)
    try {
      const rows = await fetchOwnerListings(ownerId)
      setListings(rows)
      // Signed URLs for the first photo of each card (bucket is private).
      const paths = rows.map((r) => r.photos?.[0]).filter(Boolean) as string[]
      const refs = await signPhotos(paths)
      setPreviews(Object.fromEntries(refs.map((p) => [p.path, p.url])))
    } catch (err) {
      console.warn('Unable to load listings:', err)
      setLoadError(friendlyError(err, 'We could not load your properties.'))
    } finally {
      setLoading(false)
    }
  }, [ownerId])

  useEffect(() => { void load() }, [load])

  const metrics = useMemo(() => {
    const rooms = listings.reduce((sum, l) => sum + l.rooms.length, 0)
    const beds = listings.reduce(
      (sum, l) => sum + l.rooms.reduce((s, r) => s + (r.available_beds ?? 0), 0), 0)
    return [
      { label: 'Total PG properties', value: listings.length, note: 'Listings you manage', icon: Building2, color: 'purple' },
      { label: 'Published listings', value: listings.filter((l) => l.status === 'published').length, note: 'Visible to students', icon: Globe, color: 'green' },
      { label: 'Draft listings', value: listings.filter((l) => l.status === 'draft').length, note: 'Not visible yet', icon: FileEdit, color: 'orange' },
      { label: 'Total rooms', value: rooms, note: `${beds} beds available`, icon: DoorOpen, color: 'pink' },
    ]
  }, [listings])

  async function runAction(id: string, fn: () => Promise<string | null>) {
    setBusyId(id)
    setActionError(null)
    const error = await fn()
    setBusyId(null)
    if (error) setActionError(error)
    else await load()
  }

  function confirmDelete(listing: ListingWithRooms) {
    const ok = window.confirm(
      `Delete "${listing.name}"?\n\nThis permanently removes the property, its ${listing.rooms.length} rooms and its photos. This cannot be undone.`
    )
    if (ok) void runAction(listing.id, () => deleteListing(listing.id))
  }

  return (
    <div className="stack-lg">
      <section className="page-intro">
        <p className="eyebrow">OWNER WORKSPACE</p>
        <h1>Good afternoon, <span>{firstName}</span>.</h1>
        <p className="muted">
          {listings.length > 0
            ? `You manage ${listings.length} ${listings.length === 1 ? 'property' : 'properties'} on StayNest.`
            : 'Create your first property to start receiving student applications.'}
        </p>
      </section>

      {actionError && (
        <div className="profile-alert" role="alert">
          <AlertTriangle size={15} /> {actionError}
        </div>
      )}

      <div className="metric-grid">
        {metrics.map((m) => (
          <div className="metric-card" key={m.label}>
            <div className={`service-icon ${m.color}`}><m.icon /></div>
            <small>{m.label}</small>
            <h2>{loading ? '—' : m.value}</h2>
            <p>{m.note}</p>
          </div>
        ))}
      </div>

      <section className="panel">
        <div className="section-head">
          <div>
            <h2>My properties</h2>
            <p className="muted">Edit, publish, pause or remove your PG listings.</p>
          </div>
          <Link to="/owner/listings/new" className="button button-primary">
            <Plus size={16} /> Add New PG
          </Link>
        </div>

        {loading && (
          <div className="empty-state">
            <span className="spinner dark spinner-lg" />
            <b>Loading your properties…</b>
          </div>
        )}

        {!loading && loadError && (
          <div className="empty-state">
            <AlertTriangle size={22} />
            <b>Could not load your properties</b>
            <p className="muted">{loadError}</p>
            <button className="button button-outline" onClick={() => void load()}>
              <RefreshCw size={15} /> Try again
            </button>
          </div>
        )}

        {!loading && !loadError && listings.length === 0 && (
          <div className="empty-state">
            <Building2 size={26} />
            <b>You haven't added a property yet</b>
            <p className="muted">Add your first PG with rooms, pricing and photos — students can find it once you publish.</p>
            <Link to="/owner/listings/new" className="button button-primary">
              <Plus size={16} /> Add New PG
            </Link>
          </div>
        )}

        {!loading && !loadError && listings.length > 0 && (
          <div className="listing-grid">
            {listings.map((listing) => {
              const bedCount = listing.rooms.reduce((s, r) => s + (r.available_beds ?? 0), 0)
              const cover = listing.photos?.[0]
              return (
                <article className="listing-card" key={listing.id}>
                  <div className="listing-cover">
                    {cover && previews[cover] ? (
                      <img src={previews[cover]} alt={listing.name} />
                    ) : (
                      <div className="listing-cover-fallback"><Building2 size={24} /></div>
                    )}
                    <span className={statusClass[listing.status] ?? 'status'}>
                      {statusLabel[listing.status] ?? listing.status}
                    </span>
                  </div>
                  <div className="listing-body">
                    <h3>{listing.name}</h3>
                    <p className="muted listing-loc">
                      <MapPin size={13} /> {[listing.area, listing.city].filter(Boolean).join(', ') || 'Location not set'}
                    </p>
                    <div className="listing-facts">
                      <span><b>₹{(listing.monthly_rent ?? 0).toLocaleString('en-IN')}</b> / month</span>
                      <span><DoorOpen size={13} /> {listing.rooms.length} {listing.rooms.length === 1 ? 'room' : 'rooms'}</span>
                      <span><BedDouble size={13} /> {bedCount} beds free</span>
                    </div>
                    <div className="listing-actions">
                      <Link to={`/owner/listings/${listing.id}/edit`} className="button button-outline">
                        <FileEdit size={14} /> Edit
                      </Link>
                      {listing.status === 'draft' && (
                        <button
                          className="button button-primary"
                          disabled={busyId === listing.id}
                          onClick={() => void runAction(listing.id, () => setListingStatus(listing.id, 'published'))}
                        >
                          {busyId === listing.id ? <span className="spinner" /> : <Globe size={14} />} Publish
                        </button>
                      )}
                      {listing.status === 'published' && (
                        <button
                          className="button button-outline"
                          disabled={busyId === listing.id}
                          onClick={() => void runAction(listing.id, () => setListingStatus(listing.id, 'paused'))}
                        >
                          {busyId === listing.id ? <span className="spinner dark" /> : <PauseCircle size={14} />} Pause
                        </button>
                      )}
                      {listing.status === 'paused' && (
                        <button
                          className="button button-primary"
                          disabled={busyId === listing.id}
                          onClick={() => void runAction(listing.id, () => setListingStatus(listing.id, 'published'))}
                        >
                          {busyId === listing.id ? <span className="spinner" /> : <Globe size={14} />} Republish
                        </button>
                      )}
                      <button
                        className="icon-button listing-delete"
                        title="Delete property"
                        disabled={busyId === listing.id}
                        onClick={() => confirmDelete(listing)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <section className="panel applications-panel">
        <div className="section-head">
          <div>
            <h2>Applications</h2>
            <p className="muted">Students who applied to your properties — review, contact, accept or reject.</p>
          </div>
          <span className="count-pill">{appsLoading ? '…' : `${apps.length} total`}</span>
        </div>

        {appsLoading && (
          <div className="empty-state">
            <span className="spinner dark spinner-lg" />
            <b>Loading applications…</b>
          </div>
        )}

        {!appsLoading && appsError && (
          <div className="profile-alert" role="alert">
            <CircleAlert size={15} />
            <span>{appsError}</span>
            <button className="text-button" onClick={() => void loadApplications()}>
              <RefreshCw size={13} /> Retry
            </button>
          </div>
        )}

        {!appsLoading && appActionError && (
          <div className="profile-alert" role="alert">
            <AlertTriangle size={15} />
            <span>{appActionError}</span>
          </div>
        )}

        {!appsLoading && !appsError && apps.length === 0 && (
          <div className="empty-state">
            <Inbox size={26} />
            <b>No applications yet</b>
            <p className="muted">
              Applications arrive here as soon as students apply to your published listings.
            </p>
            <Link className="button button-outline" to="/find">See your listings live</Link>
          </div>
        )}

        {apps.length > 0 && (
          <div className="application-list">
            {apps.map((app) => {
              // Name/message/move-in come from the row snapshot and are
              // visible immediately; phone/email arrive only through the
              // post-decision RPC (null while pending/rejected/withdrawn).
              const contact = applicantContacts[app.id]
              const name = app.student_name || contact?.name || 'Student applicant'
              const phone = contact?.phone ?? null
              const email = contact?.email ?? null
              const canReview = ['pending', 'contacted', 'visit_scheduled'].includes(app.status)
              const busy = busyAppId === app.id
              return (
                <div className="application-row app-row-wide" key={app.id}>
                  <div className="application-info">
                    <b>{name}</b>
                    <small>
                      <MapPin size={12} /> {app.listing?.name ?? 'Property'}
                      {app.listing
                        ? ` · ${[app.listing.area, app.listing.city].filter(Boolean).join(', ')}`
                        : ''}
                    </small>
                    <small className="app-contact">
                      {phone && <span><Phone size={12} /> {phone}</span>}
                      {email && <span><Mail size={12} /> {email}</span>}
                      {!phone && !email && canReview && (
                        <span className="muted">Contact details unlock after acceptance</span>
                      )}
                    </small>
                    {app.message && (
                      <p className="app-message"><MessageSquare size={12} /> {app.message}</p>
                    )}
                    <small>
                      <CalendarDays size={12} /> Applied {formatDate(app.created_at)}
                      {app.move_in_date ? ` · Move-in ${formatDate(app.move_in_date)}` : ' · Move-in not set'}
                    </small>
                  </div>

                  <div className="application-side">
                    <span className={STATUS_CLASS[app.status] ?? 'status'}>
                      {STATUS_LABEL[app.status] ?? app.status}
                    </span>

                    {canReview ? (
                      <div className="app-actions">
                        <button
                          className="button button-outline"
                          disabled={busy}
                          title="Mark as contacted"
                          onClick={() => void runAppAction(app, 'contacted')}
                        >
                          {busy ? <span className="spinner dark" /> : <PhoneCall size={14} />} Contacted
                        </button>
                        <button
                          className="button button-outline"
                          disabled={busy}
                          title="Mark as visit scheduled"
                          onClick={() => void runAppAction(app, 'visit_scheduled')}
                        >
                          {busy ? <span className="spinner dark" /> : <CalendarCheck size={14} />} Visit
                        </button>
                        <button
                          className="button button-primary"
                          disabled={busy}
                          title="Accept application"
                          onClick={() => void runAppAction(app, 'accepted')}
                        >
                          {busy ? <span className="spinner" /> : <Check size={14} />} Accept
                        </button>
                        <button
                          className="button button-outline reject"
                          disabled={busy}
                          title="Reject application"
                          onClick={() => void runAppAction(app, 'rejected')}
                        >
                          {busy ? <span className="spinner dark" /> : <X size={14} />} Reject
                        </button>
                      </div>
                    ) : (
                      <small className="app-decided">
                        {app.status === 'withdrawn'
                          ? 'The student withdrew this application.'
                          : app.status === 'rejected'
                            ? 'You rejected this application.'
                            : app.status === 'accepted'
                              ? 'Accepted — you and this student can now see each other’s contact details.'
                              : app.status === 'allocated'
                                ? 'Spot allocated — contact details are shared on both sides.'
                                : ''}
                      </small>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}

/** "12 Jan 2027" for application / move-in dates. */
function formatDate(value: string | null | undefined): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}
