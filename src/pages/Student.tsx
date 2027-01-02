import { useCallback, useEffect, useState, type FormEvent, type InputHTMLAttributes } from 'react'
import { Link } from 'react-router-dom'
import {
  UserRound, GraduationCap, CalendarDays, MapPin, Phone, CircleAlert,
  RefreshCw, RotateCcw, CheckCircle2, Undo2,
} from 'lucide-react'
import { useAuth, type Profile } from '../context/AuthContext'
import LoadingScreen from '../components/LoadingScreen'
import {
  fetchMyApplications, withdrawApplication, fetchOwnerContact,
  STATUS_CLASS, STATUS_LABEL, ownerResponse, isActiveStatus,
} from '../lib/applications'
import type { ApplicationView } from '../lib/applications'

/** First non-empty string among likely profile columns (schema-tolerant:
 *  columns that don't exist simply return '' and we show a placeholder). */
function pick(profile: Profile | null, keys: string[]): string {
  if (!profile) return ''
  for (const key of keys) {
    const value = profile[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function formatMoveIn(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
    const date = new Date(value)
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
    }
  }
  return value
}

function initialsFor(source: string): string {
  return source
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase()
}

/** "12 Jan 2027" for application / move-in dates (empty input → ""). */
function formatDate(value: string | null | undefined): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

type EditForm = {
  fullName: string
  phone: string
  education: string
  college: string
  city: string
  moveIn: string
}

type FieldErrors = Partial<Record<keyof EditForm, string>>

const EMPTY_FORM: EditForm = { fullName: '', phone: '', education: '', college: '', city: '', moveIn: '' }

/** Indian/mobile friendly: optional +, 7–15 digits, spaces/dashes/brackets allowed. */
function isValidPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '')
  return digits.length >= 7 && digits.length <= 15 && /^\+?[\d\s\-().]+$/.test(value)
}

export default function Student() {
  const { profile, user, loading, profileLoading, profileError, profileMissing, refreshProfile, updateProfile } = useAuth()

  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<EditForm>(EMPTY_FORM)
  const [initial, setInitial] = useState<EditForm>(EMPTY_FORM)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedNote, setSavedNote] = useState<string | null>(null)

  // ---- My applications (real rows from `applications`) ----
  const [apps, setApps] = useState<ApplicationView[]>([])
  const [appsLoading, setAppsLoading] = useState(true)
  const [appsError, setAppsError] = useState<string | null>(null)
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null)
  // Owner contact for accepted applications (released by the database only
  // once the owner has accepted this exact application).
  const [ownerContacts, setOwnerContacts] = useState<Record<string, { name: string | null; phone: string | null }>>({})

  const loadApplications = useCallback(async () => {
    if (!user) {
      setApps([])
      setAppsLoading(false)
      return
    }
    setAppsLoading(true)
    setAppsError(null)
    try {
      const rows = await fetchMyApplications(user.id)
      setApps(rows)
      const withContact = rows.filter((row) => row.status === 'accepted' || row.status === 'allocated')
      const entries = await Promise.all(
        withContact.map(async (row) => [row.id, await fetchOwnerContact(row.id)] as const),
      )
      const map: Record<string, { name: string | null; phone: string | null }> = {}
      for (const [id, contact] of entries) if (contact) map[id] = contact
      setOwnerContacts(map)
    } catch (err) {
      setAppsError(err instanceof Error ? err.message : 'We could not load your applications.')
    } finally {
      setAppsLoading(false)
    }
  }, [user])

  useEffect(() => { void loadApplications() }, [loadApplications])

  async function handleWithdraw(app: ApplicationView) {
    const label = app.listing?.name ?? 'this property'
    if (!window.confirm(`Withdraw your application for "${label}"?\n\nThe owner will see it as withdrawn. This cannot be undone.`)) return
    setWithdrawingId(app.id)
    setAppsError(null)
    const error = await withdrawApplication(app.id)
    setWithdrawingId(null)
    if (error) {
      setAppsError(error)
      return
    }
    await loadApplications()
  }

  // Auto-hide the "saved" confirmation after a few seconds.
  useEffect(() => {
    if (!savedNote) return
    const timer = setTimeout(() => setSavedNote(null), 5000)
    return () => clearTimeout(timer)
  }, [savedNote])

  // Loading state while the profile is being fetched for the first time
  // (or while a retry is in flight after an error / missing row).
  if (loading || (profileLoading && !profile && !profileError && !profileMissing)) {
    return <LoadingScreen label="Loading your profile…" />
  }

  const fullName = String(profile?.full_name || profile?.name || '').trim()
  const email = String(profile?.email || user?.email || '').trim()
  const initials = initialsFor(fullName || email) || 'SN'

  const course = pick(profile, ['education', 'course', 'qualification', 'degree'])
  const college = pick(profile, ['college', 'institute', 'school', 'university'])
  const education = [course, college].filter(Boolean).join(' · ')
  const city = pick(profile, ['city', 'location'])
  const phone = pick(profile, ['phone', 'phone_number', 'mobile'])
  const rawMoveIn = pick(profile, ['move_in_date', 'move_in', 'moveInDate', 'available_from'])
  const moveIn = formatMoveIn(rawMoveIn)
  // Only prefill the date input when the stored value is a real date.
  const moveInDateValue = /^\d{4}-\d{2}-\d{2}/.test(rawMoveIn) ? rawMoveIn.slice(0, 10) : ''

  const notice = profileError
    ? // Fetch failed: show the real server error so it can be acted on.
      { variant: 'error' as const, text: profileError, recover: false }
    : !profile
      ? // Read succeeded but returned no row: offer a recovery path instead of
        // leaving a permanently disabled Edit button behind.
        {
          variant: 'neutral' as const,
          recover: profileMissing,
          text: profileMissing
            ? "We couldn't find your profile record for this account. It may not have been created yet — try again, and if it still doesn't appear, reload the page or contact support."
            : "We couldn't find your profile details yet. They may still be syncing — try refreshing.",
        }
      : null

  function startEdit() {
    const next: EditForm = {
      fullName,
      phone,
      education: course,
      college,
      city,
      moveIn: moveInDateValue,
    }
    setForm(next)
    setInitial(next)
    setFieldErrors({})
    setFormError(null)
    setSavedNote(null)
    setEditing(true)
  }

  function cancelEdit() {
    setEditing(false)
    setFieldErrors({})
    setFormError(null)
  }

  function validate(): boolean {
    const errors: FieldErrors = {}
    const name = form.fullName.trim()
    if (!name) errors.fullName = 'Please enter your full name.'
    else if (name.length < 2) errors.fullName = 'Your name should be at least 2 characters.'
    else if (name.length > 80) errors.fullName = 'Please keep your name under 80 characters.'

    const trimmedPhone = form.phone.trim()
    if (trimmedPhone && !isValidPhone(trimmedPhone)) {
      errors.phone = 'Enter a valid phone number (7–15 digits, optional +).'
    }

    if (form.moveIn && !/^\d{4}-\d{2}-\d{2}$/.test(form.moveIn)) {
      errors.moveIn = 'Please choose a valid date.'
    }

    setFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setFormError(null)
    if (!validate()) return

    // Send only what changed — a no-op save just closes the form.
    const patch: Record<string, string | null> = {}
    if (form.fullName.trim() !== initial.fullName) patch.full_name = form.fullName.trim()
    if (form.phone.trim() !== initial.phone) patch.phone = form.phone.trim() || null
    if (form.education.trim() !== initial.education) patch.education = form.education.trim() || null
    if (form.college.trim() !== initial.college) patch.college = form.college.trim() || null
    if (form.city.trim() !== initial.city) patch.city = form.city.trim() || null
    if (form.moveIn !== initial.moveIn) patch.move_in_date = form.moveIn || null

    if (Object.keys(patch).length === 0) {
      setEditing(false)
      setSavedNote('Your profile is already up to date.')
      return
    }

    setSaving(true)
    const { error } = await updateProfile(patch)
    setSaving(false)

    if (error) {
      // Stay in edit mode so nothing the user typed is lost.
      setFormError(error)
      return
    }
    setEditing(false)
    setSavedNote('Profile updated successfully.')
  }

  function field(
    key: keyof EditForm,
    label: string,
    props: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'id'> = {},
  ) {
    const value = form[key]
    return (
      <div className="field">
        <label htmlFor={`edit-${key}`}>{label}</label>
        <input
          id={`edit-${key}`}
          className={`input${fieldErrors[key] ? ' invalid' : ''}`}
          value={value}
          onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
          aria-invalid={Boolean(fieldErrors[key])}
          disabled={saving}
          {...props}
        />
        {fieldErrors[key] && <p className="field-error">{fieldErrors[key]}</p>}
      </div>
    )
  }

  return (
    <div className="stack-lg">
      <section className="page-intro">
        <p className="eyebrow">YOUR ACCOUNT</p>
        <h1>Student profile</h1>
        <p className="muted">Your profile and accommodation applications in one place.</p>
      </section>

      <div className="profile-layout">
        <section className="panel profile-card">
          {notice && (
            <div
              className={`profile-alert${notice.variant === 'error' ? '' : ' neutral'}`}
              role={notice.variant === 'error' ? 'alert' : 'status'}
            >
              <CircleAlert size={15} />
              <span>{notice.text}</span>
              <button className="text-button" onClick={() => void refreshProfile()}>
                <RefreshCw size={13} /> Retry
              </button>
              {notice.recover && (
                <button className="text-button" onClick={() => window.location.reload()}>
                  <RotateCcw size={13} /> Reload page
                </button>
              )}
            </div>
          )}

          {!editing && savedNote && (
            <div className="profile-alert success" role="status">
              <CheckCircle2 size={15} />
              <span>{savedNote}</span>
            </div>
          )}

          {editing ? (
            <form className="profile-edit" onSubmit={handleSave} noValidate>
              <div className="profile-avatar" title={email || undefined}>{initials}</div>

              <div className="field">
                <label htmlFor="edit-email">Email</label>
                <input
                  id="edit-email"
                  className="input"
                  type="email"
                  value={email}
                  readOnly
                  aria-readonly="true"
                  title="Your email comes from Supabase Auth and can't be changed here"
                  disabled={saving}
                />
                <p className="field-hint">Verified by Supabase Auth · not editable</p>
              </div>

              {field('fullName', 'Full name', {
                type: 'text',
                autoComplete: 'name',
                maxLength: 80,
                placeholder: 'Your full name',
              })}
              {field('phone', 'Phone number', {
                type: 'tel',
                autoComplete: 'tel',
                maxLength: 20,
                placeholder: '+91 98765 43210',
              })}
              {field('education', 'Education / Course', {
                type: 'text',
                maxLength: 120,
                placeholder: 'e.g. B.Tech',
              })}
              {field('college', 'College / Institute', {
                type: 'text',
                maxLength: 120,
                placeholder: 'e.g. IGDTUW',
              })}
              {field('city', 'City', {
                type: 'text',
                maxLength: 80,
                placeholder: 'e.g. New Delhi',
              })}
              {field('moveIn', 'Move-in date', { type: 'date' })}

              {formError && (
                <div className="profile-alert" role="alert">
                  <CircleAlert size={15} />
                  <span>{formError}</span>
                </div>
              )}

              <div className="profile-actions">
                <button className="button button-primary" type="submit" disabled={saving}>
                  {saving && <span className="spinner" aria-hidden="true" />}
                  {saving ? 'Saving…' : 'Save changes'}
                </button>
                <button
                  className="button button-outline"
                  type="button"
                  onClick={cancelEdit}
                  disabled={saving}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="profile-avatar" title={email || undefined}>{initials}</div>
              {fullName ? <h2>{fullName}</h2> : <h2 className="placeholder-text">Add your name</h2>}
              <p className="muted">Student profile{email ? ` · ${email}` : ''}</p>

              <div className="profile-detail">
                <GraduationCap />
                {education || <span className="placeholder-text">Course · college not added yet</span>}
              </div>
              <div className="profile-detail">
                <MapPin />
                {city || <span className="placeholder-text">City not added yet</span>}
              </div>
              <div className="profile-detail">
                <CalendarDays />
                {moveIn || <span className="placeholder-text">Move-in date not set</span>}
              </div>
              <div className="profile-detail">
                <Phone />
                {phone || <span className="placeholder-text">Phone number not added</span>}
              </div>

              {profile && (
                <button
                  className="button button-outline full"
                  onClick={startEdit}
                  title="Edit your profile"
                >
                  Edit profile
                </button>
              )}
            </>
          )}
        </section>

        <section className="panel applications-panel">
          <div className="section-head">
            <div>
              <h2>My applications</h2>
              <p className="muted">Keep track of your accommodation journey.</p>
            </div>
            <span className="count-pill">
              {appsLoading ? '…' : `${apps.filter((app) => isActiveStatus(app.status)).length} active`}
            </span>
          </div>

          {appsLoading && (
            <div className="empty-state">
              <span className="spinner dark spinner-lg" />
              <b>Loading your applications…</b>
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

          {!appsLoading && !appsError && apps.length === 0 && (
            <div className="empty-state">
              <b>No applications yet</b>
              <p className="muted">When you apply to a PG, it will show up here.</p>
              <Link className="button button-primary" to="/find">
                <UserRound size={15} /> Find a PG
              </Link>
            </div>
          )}

          {apps.length > 0 && (
            <div className="application-list">
              {apps.map((app) => {
                const contact = ownerContacts[app.id]
                return (
                  <div className="application-row" key={app.id}>
                    <div className="application-info">
                      <b>{app.listing?.name ?? 'Property no longer listed'}</b>
                      <small>
                        <MapPin size={12} />{' '}
                        {app.listing
                          ? [app.listing.area, app.listing.city].filter(Boolean).join(', ') || 'Location not set'
                          : 'This property is no longer visible to students'}
                      </small>
                      <small>
                        <CalendarDays size={12} /> Applied {formatDate(app.created_at)}
                        {app.move_in_date ? ` · Move-in ${formatDate(app.move_in_date)}` : ' · Move-in not set'}
                      </small>
                      <small className="app-response">{ownerResponse(app.status)}</small>
                      {contact?.phone && (
                        <small className="app-contact">
                          <Phone size={12} /> Owner contact: {contact.name ? `${contact.name} · ` : ''}{contact.phone}
                        </small>
                      )}
                    </div>
                    <div className="application-side">
                      <span className={STATUS_CLASS[app.status] ?? 'status'}>
                        {STATUS_LABEL[app.status] ?? app.status}
                      </span>
                      {app.status === 'pending' && (
                        <button
                          className="button button-outline"
                          disabled={withdrawingId === app.id}
                          onClick={() => void handleWithdraw(app)}
                        >
                          {withdrawingId === app.id
                            ? <span className="spinner dark" aria-hidden="true" />
                            : <Undo2 size={14} />}
                          Withdraw
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>

      <div className="demo-note">Your personal address, guardian details and documents should only be shared with a PG when you choose to apply and consent.</div>
    </div>
  )
}
