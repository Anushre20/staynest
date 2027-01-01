import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { Mail, Lock, UserRound, ArrowRight, CircleAlert, Search, Building2, RotateCcw } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import AuthLayout from '../../components/AuthLayout'
import LoadingScreen from '../../components/LoadingScreen'
import { useAuth, dashboardFor, friendlyAuthError, type AccountIntent } from '../../context/AuthContext'
import { stashOtpRequest } from '../../lib/otp'

const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())

type FieldErrors = { fullName?: string; email?: string; password?: string; confirm?: string }

export default function Signup() {
  const { session, profile, loading, profileLoading, clearAuthError, signUp } = useAuth()
  const navigate = useNavigate()

  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [intent, setIntent] = useState<AccountIntent>('seeker')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [needsConfirmation, setNeedsConfirmation] = useState(false)
  const [resent, setResent] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(0)

  useEffect(() => {
    if (resendCooldown <= 0) return
    const timer = setInterval(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000)
    return () => clearInterval(timer)
  }, [resendCooldown <= 0])

  if (loading || (session && profileLoading)) return <LoadingScreen label="Restoring your session…" full />
  if (session) return <Navigate to={dashboardFor(profile)} replace />

  function validate(): boolean {
    const errors: FieldErrors = {}
    if (!fullName.trim()) errors.fullName = 'Enter your full name.'
    else if (fullName.trim().length < 2) errors.fullName = 'Please enter at least 2 characters.'

    if (!email.trim()) errors.email = 'Enter your email address.'
    else if (!isValidEmail(email)) errors.email = 'Enter a valid email address.'

    if (!password) errors.password = 'Choose a password.'
    else if (password.length < 8) errors.password = 'Use at least 8 characters.'

    if (!confirm) errors.confirm = 'Confirm your password.'
    else if (confirm !== password) errors.confirm = 'Passwords do not match.'

    setFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    clearAuthError()
    setFormError(null)
    setResent(false)
    if (!validate()) return

    setBusy(true)
    const { error, needsConfirmation: confirmed } = await signUp({
      email,
      password,
      fullName,
      intent,
    })
    setBusy(false)

    if (error) {
      setFormError(error)
      return
    }
    if (confirmed) {
      setNeedsConfirmation(true)
      stashOtpRequest({ email: email.trim(), purpose: 'signup' })
      setResendCooldown(45)
    }
    // Otherwise confirmation is disabled and the session is already active;
    // the redirect above takes over.
  }

  async function handleResend() {
    setFormError(null)
    setResent(false)
    const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim() })
    if (error) {
      setFormError(friendlyAuthError(error))
      return
    }
    setResent(true)
    setResendCooldown(45)
  }

  function enterConfirmationCode() {
    stashOtpRequest({ email: email.trim(), purpose: 'signup' })
    navigate('/verify-otp', { state: { email: email.trim(), purpose: 'signup' }, replace: true })
  }

  if (needsConfirmation) {
    return (
      <AuthLayout>
        <h1>Check your email</h1>
        <p className="auth-sub">One more step to activate your StayNest account.</p>

        {formError && (
          <div className="auth-alert error" role="alert">
            <CircleAlert size={16} />
            <span>{formError}</span>
          </div>
        )}

        <div className="auth-alert success" role="status">
          <Mail size={16} />
          <div>
            <b>Confirmation sent to {email.trim()}</b>
            <p>
              Open the link in that email to confirm your account, then log in.
              {intent === 'owner' && ' Owner access is verified by our team before your dashboard unlocks.'}
            </p>
          </div>
        </div>

        <button className="button button-primary full" type="button" onClick={enterConfirmationCode}>
          <ArrowRight size={15} /> Enter the 6-digit code instead
        </button>
        <Link className="button button-outline full" to="/login">Continue to login</Link>
        {intent === 'owner' && (
          <Link className="button button-outline full" to="/owner/apply">
            <Building2 size={15} /> Start owner onboarding
          </Link>
        )}

        <div className="auth-links">
          <button className="text-button" type="button" onClick={handleResend} disabled={resendCooldown > 0}>
            <RotateCcw size={14} />
            {resendCooldown > 0 ? `Resend email (${resendCooldown}s)` : 'Resend confirmation email'}
          </button>
          <span>
            Wrong address? <button className="text-button" type="button" onClick={() => setNeedsConfirmation(false)}>Change details</button>
          </span>
        </div>
        {resent && <p className="field-hint">Confirmation email sent again.</p>}
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      <h1>Create your account</h1>
      <p className="auth-sub">Join StayNest to discover PGs, apply to stays and manage your home.</p>

      {formError && (
        <div className="auth-alert error" role="alert">
          <CircleAlert size={16} />
          <span>{formError}</span>
        </div>
      )}

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label htmlFor="signup-name">Full name</label>
          <input
            id="signup-name"
            className={`input${fieldErrors.fullName ? ' invalid' : ''}`}
            type="text"
            autoComplete="name"
            placeholder="Your full name"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            aria-invalid={Boolean(fieldErrors.fullName)}
          />
          {fieldErrors.fullName && <p className="field-error">{fieldErrors.fullName}</p>}
        </div>

        <div className="field">
          <label htmlFor="signup-email">Email address</label>
          <input
            id="signup-email"
            className={`input${fieldErrors.email ? ' invalid' : ''}`}
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={Boolean(fieldErrors.email)}
          />
          {fieldErrors.email && <p className="field-error">{fieldErrors.email}</p>}
        </div>

        <div className="field">
          <label htmlFor="signup-password">Password</label>
          <input
            id="signup-password"
            className={`input${fieldErrors.password ? ' invalid' : ''}`}
            type="password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={Boolean(fieldErrors.password)}
          />
          {fieldErrors.password ? (
            <p className="field-error">{fieldErrors.password}</p>
          ) : (
            <p className="field-hint">Use at least 8 characters.</p>
          )}
        </div>

        <div className="field">
          <label htmlFor="signup-confirm">Confirm password</label>
          <input
            id="signup-confirm"
            className={`input${fieldErrors.confirm ? ' invalid' : ''}`}
            type="password"
            autoComplete="new-password"
            placeholder="Repeat your password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            aria-invalid={Boolean(fieldErrors.confirm)}
          />
          {fieldErrors.confirm && <p className="field-error">{fieldErrors.confirm}</p>}
        </div>

        <div className="field">
          <span className="field-label">I am joining as</span>
          <div className="intent-grid" role="radiogroup" aria-label="Account intent">
            <button
              type="button"
              role="radio"
              aria-checked={intent === 'seeker'}
              className={`intent-option${intent === 'seeker' ? ' selected' : ''}`}
              onClick={() => setIntent('seeker')}
            >
              <span className="intent-top"><Search size={16} /> I'm looking for a PG</span>
              <p>Discover stays, compare rooms and apply as a resident.</p>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={intent === 'owner'}
              className={`intent-option${intent === 'owner' ? ' selected' : ''}`}
              onClick={() => setIntent('owner')}
            >
              <span className="intent-top"><Building2 size={16} /> I manage a PG</span>
              <p>Owner dashboards unlock after our team verifies your property.</p>
            </button>
          </div>
        </div>

        <button className="button button-primary full" type="submit" disabled={busy}>
          {busy ? <span className="spinner" aria-hidden="true" /> : <UserRound size={15} />}
          {busy ? 'Creating account…' : 'Create account'}
        </button>
      </form>

      <div className="auth-links">
        <span>Already have an account? <Link to="/login">Log in</Link></span>
      </div>
    </AuthLayout>
  )
}
