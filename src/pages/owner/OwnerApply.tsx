import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import {
  Building2,
  CircleAlert,
  CheckCircle2,
  Clock,
  RefreshCw,
  ArrowRight,
  ShieldCheck,
  Send,
} from 'lucide-react'
import { supabase } from '../../lib/supabase'
import LoadingScreen from '../../components/LoadingScreen'
import { useAuth, isOwner, SEEKER_DASHBOARD, type Profile } from '../../context/AuthContext'

/** Row shape of `public.owner_applications` (see supabase/owner_onboarding.sql). */
type OwnerApplication = {
  id: string
  user_id: string
  full_name: string
  phone: string
  city: string
  contact_details: string | null
  status: 'pending' | 'approved' | 'rejected'
  created_at: string
  decided_at?: string | null
}

type FieldErrors = Partial<Record<'fullName' | 'phone' | 'city' | 'contact', string>>

/** First non-empty string among likely profile columns (schema-tolerant). */
function pick(profile: Profile | null, keys: string[]): string {
  if (!profile) return ''
  for (const key of keys) {
    const value = profile[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

/** Optional +, 7–15 digits, spaces/dashes/brackets allowed. */
function isValidPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '')
  return digits.length >= 7 && digits.length <= 15 && /^\+?[\d\s\-().]+$/.test(value)
}

function friendlySubmitError(message: string, code?: string): string {
  const m = (message || '').toLowerCase()
  if (code === '23505' || m.includes('duplicate') || m.includes('unique')) {
    return 'You already have an application waiting for review. We will notify you once it is decided.'
  }
  if (code === '42501' || m.includes('row-level security') || m.includes('permission denied')) {
    return "We couldn't submit your application — your session may have expired. Refresh and try again."
  }
  if (m.includes('network') || m.includes('failed to fetch') || m.includes('fetch')) {
    return 'Network error. Check your connection and try again.'
  }
  if (m.includes('check constraint')) {
    return 'Please check the details you entered and try again.'
  }
  return "We couldn't submit your application right now. Please try again."
}

function formatDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
}

export default function OwnerApply() {
  const { session, user, profile, loading, profileLoading, profileError, refreshProfile } = useAuth()

  const [application, setApplication] = useState<OwnerApplication | null>(null)
  const [appLoading, setAppLoading] = useState(true)
  const [appError, setAppError] = useState<string | null>(null)

  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [city, setCity] = useState('')
  const [contact, setContact] = useState('')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [prefilled, setPrefilled] = useState(false)

  const userId = user?.id ?? null

  const loadApplication = useCallback(async () => {
    if (!userId) {
      setAppLoading(false)
      return
    }
    setAppLoading(true)
    setAppError(null)
    try {
      // RLS restricts this to the caller's own rows.
      const { data, error } = await supabase
        .from('owner_applications')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (error) {
        console.warn('Unable to load owner application:', error.message)
        const detail = error.code ? `${error.code}: ${error.message}` : error.message
        setAppError(`We couldn't check your application status. (${detail})`)
        return
      }
      setApplication((data ?? null) as OwnerApplication | null)
    } finally {
      setAppLoading(false)
    }
  }, [userId])

  /** Reloads BOTH the application row and the secure profile (role),
   *  so an approval granted server-side is picked up immediately. */
  const recheck = useCallback(async () => {
    await Promise.all([loadApplication(), refreshProfile()])
  }, [loadApplication, refreshProfile])

  useEffect(() => {
    void loadApplication()
  }, [loadApplication])

  // Prefill from the profile once, without overwriting anything already typed.
  useEffect(() => {
    if (prefilled || !profile) return
    setFullName((prev) => prev || String(profile.full_name || profile.name || '').trim())
    setPhone((prev) => prev || pick(profile, ['phone', 'phone_number', 'mobile']))
    setCity((prev) => prev || pick(profile, ['city', 'location']))
    setPrefilled(true)
  }, [profile, prefilled])

  // ---- guards (after all hooks) -------------------------------------
  if (loading) return <LoadingScreen label="Checking your session…" full />
  if (!session) return <Navigate to="/login" replace state={{ from: '/owner/apply' }} />
  if (isOwner(profile)) return <Navigate to="/owner" replace />
  if (profileLoading && !profile && !profileError) return <LoadingScreen label="Loading your profile…" />

  const status = application?.status ?? null

  function validate(): boolean {
    const errors: FieldErrors = {}
    const name = fullName.trim()
    if (!name) errors.fullName = 'Please enter your full name.'
    else if (name.length < 2) errors.fullName = 'Your name should be at least 2 characters.'
    else if (name.length > 120) errors.fullName = 'Please keep your name under 120 characters.'

    const trimmedPhone = phone.trim()
    if (!trimmedPhone) errors.phone = 'Please enter a contact phone number.'
    else if (!isValidPhone(trimmedPhone)) errors.phone = 'Enter a valid phone number (7–15 digits, optional +).'

    const trimmedCity = city.trim()
    if (!trimmedCity) errors.city = 'Please enter the city your PG is in.'
    else if (trimmedCity.length < 2) errors.city = 'City should be at least 2 characters.'
    else if (trimmedCity.length > 80) errors.city = 'Please keep the city under 80 characters.'

    const trimmedContact = contact.trim()
    if (!trimmedContact) errors.contact = 'Tell us how we can verify your PG.'
    else if (trimmedContact.length < 10) errors.contact = 'Please add a little more detail (at least 10 characters).'
    else if (trimmedContact.length > 1000) errors.contact = 'Please keep this under 1000 characters.'

    setFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setFormError(null)
    if (!validate()) return
    if (!userId) {
      setFormError('Your session has expired. Please log in again.')
      return
    }

    setBusy(true)
    // `status` is intentionally NOT sent: the DB default (and the RLS
    // with-check) guarantee a new application can only be 'pending'.
    const { data, error } = await supabase
      .from('owner_applications')
      .insert({
        user_id: userId,
        full_name: fullName.trim(),
        phone: phone.trim(),
        city: city.trim(),
        contact_details: contact.trim(),
      })
      .select()
      .single()
    setBusy(false)

    if (error) {
      setFormError(friendlySubmitError(error.message, error.code))
      if (error.code === '23505') void loadApplication()
      return
    }

    setApplication(data as OwnerApplication)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // ---- status screens ------------------------------------------------
  if (appLoading && !application) return <LoadingScreen label="Checking your application…" />

  if (appError && !application) {
    return (
      <div className="stack-lg">
        <section className="page-intro">
          <p className="eyebrow">OWNER ONBOARDING</p>
          <h1>Become a StayNest owner</h1>
        </section>
        <section className="panel onboard-status" role="alert">
          <div className="service-icon orange"><CircleAlert /></div>
          <h1>We couldn't check your application</h1>
          <p>{appError}</p>
          <div className="denied-actions">
            <button className="button button-primary" onClick={() => void loadApplication()}>
              <RefreshCw size={15} /> Try again
            </button>
            <Link className="button button-outline" to={SEEKER_DASHBOARD}>Go to my dashboard</Link>
          </div>
        </section>
      </div>
    )
  }

  if (status === 'pending' && application) {
    return (
      <div className="stack-lg">
        <section className="page-intro">
          <p className="eyebrow">OWNER ONBOARDING</p>
          <h1>Application under review</h1>
          <p className="muted">Your account stays a seeker profile until our team approves your PG.</p>
        </section>
        <section className="panel onboard-status" role="status">
          <div className="service-icon orange"><Clock /></div>
          <h1>Thanks, {application.full_name.split(' ')[0]}</h1>
          <p>
            We received your owner application and will verify the details you provided.
            Your owner workspace unlocks automatically as soon as the StayNest team approves it.
          </p>
          <div className="onboard-meta">
            <span className="pill pending">Pending review</span>
            <span>Submitted {formatDate(application.created_at)}</span>
            <span>{application.city}</span>
          </div>
          <div className="denied-actions">
            <button className="button button-primary" onClick={() => void recheck()}>
              <RefreshCw size={15} /> Re-check my access
            </button>
            <Link className="button button-outline" to={SEEKER_DASHBOARD}>Go to my dashboard</Link>
          </div>
          <p className="field-hint onboard-hint">
            Approved already? Re-checking reloads your secure profile and opens the owner workspace.
          </p>
        </section>
      </div>
    )
  }

  if (status === 'approved' && application) {
    return (
      <div className="stack-lg">
        <section className="page-intro">
          <p className="eyebrow">OWNER ONBOARDING</p>
          <h1>You're approved</h1>
        </section>
        <section className="panel onboard-status" role="status">
          <div className="service-icon green"><CheckCircle2 /></div>
          <h1>Owner access granted</h1>
          <p>
            Your application from {formatDate(application.created_at)} was approved.
            Reload your profile to enter the owner workspace.
          </p>
          <div className="denied-actions">
            <button className="button button-primary" onClick={() => void recheck()}>
              <ArrowRight size={15} /> Open owner dashboard
            </button>
            <Link className="button button-outline" to={SEEKER_DASHBOARD}>Go to my dashboard</Link>
          </div>
        </section>
      </div>
    )
  }

  // ---- application form (no application yet, or a rejected one) ------
  const rejected = status === 'rejected'

  return (
    <div className="stack-lg">
      <section className="page-intro">
        <p className="eyebrow">OWNER ONBOARDING</p>
        <h1>Become a StayNest owner</h1>
        <p className="muted">
          Tell us about your PG. Our team verifies every owner before the workspace unlocks —
          your account stays a seeker profile until then.
        </p>
      </section>

      <section className="panel onboarding-card">
        {rejected && (
          <div className="profile-alert neutral" role="status">
            <CircleAlert size={15} />
            <span>Your previous application wasn't approved. You can submit a new one below.</span>
          </div>
        )}

        {profileError && (
          <div className="profile-alert" role="alert">
            <CircleAlert size={15} />
            <span>{profileError}</span>
            <button className="text-button" onClick={() => void refreshProfile()}>
              <RefreshCw size={13} /> Retry
            </button>
          </div>
        )}

        {formError && (
          <div className="profile-alert" role="alert">
            <CircleAlert size={15} />
            <span>{formError}</span>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label htmlFor="owner-name">Owner full name</label>
            <input
              id="owner-name"
              className={`input${fieldErrors.fullName ? ' invalid' : ''}`}
              type="text"
              autoComplete="name"
              maxLength={120}
              placeholder="Your full name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              aria-invalid={Boolean(fieldErrors.fullName)}
              disabled={busy}
            />
            {fieldErrors.fullName && <p className="field-error">{fieldErrors.fullName}</p>}
          </div>

          <div className="field">
            <label htmlFor="owner-phone">Phone number</label>
            <input
              id="owner-phone"
              className={`input${fieldErrors.phone ? ' invalid' : ''}`}
              type="tel"
              autoComplete="tel"
              maxLength={20}
              placeholder="+91 98765 43210"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              aria-invalid={Boolean(fieldErrors.phone)}
              disabled={busy}
            />
            {fieldErrors.phone ? (
              <p className="field-error">{fieldErrors.phone}</p>
            ) : (
              <p className="field-hint">Used by our team to verify your application.</p>
            )}
          </div>

          <div className="field">
            <label htmlFor="owner-city">City</label>
            <input
              id="owner-city"
              className={`input${fieldErrors.city ? ' invalid' : ''}`}
              type="text"
              autoComplete="address-level2"
              maxLength={80}
              placeholder="e.g. Gurugram"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              aria-invalid={Boolean(fieldErrors.city)}
              disabled={busy}
            />
            {fieldErrors.city && <p className="field-error">{fieldErrors.city}</p>}
          </div>

          <div className="field">
            <label htmlFor="owner-contact">Verification &amp; contact details</label>
            <textarea
              id="owner-contact"
              className={`input${fieldErrors.contact ? ' invalid' : ''}`}
              maxLength={1000}
              placeholder="PG name and address, how long you have operated it, an ID or document reference, and any other contact detail that helps us verify you."
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              aria-invalid={Boolean(fieldErrors.contact)}
              disabled={busy}
            />
            {fieldErrors.contact ? (
              <p className="field-error">{fieldErrors.contact}</p>
            ) : (
              <p className="field-hint">Only the StayNest team sees this. Never share passwords or OTPs.</p>
            )}
          </div>

          <button className="button button-primary full" type="submit" disabled={busy}>
            {busy ? <span className="spinner" aria-hidden="true" /> : <Send size={15} />}
            {busy ? 'Submitting…' : 'Submit owner application'}
          </button>
        </form>

        <div className="onboard-trust">
          <ShieldCheck size={15} />
          <span>
            Your role is assigned server-side after approval — this form cannot change your account type.
          </span>
        </div>
      </section>

      <div className="demo-note">
        <Building2 size={16} /> Owner dashboards unlock automatically once the StayNest team approves your application.
      </div>
    </div>
  )
}
