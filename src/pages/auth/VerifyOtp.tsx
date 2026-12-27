import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { KeyRound, CircleAlert, ArrowLeft, RotateCcw, Mail } from 'lucide-react'
import AuthLayout from '../../components/AuthLayout'
import LoadingScreen from '../../components/LoadingScreen'
import { useAuth, resolveAfterLogin, friendlyAuthError } from '../../context/AuthContext'
import { supabase } from '../../lib/supabase'
import { clearOtpRequest, readOtpRequest, stashOtpRequest, type OtpPurpose } from '../../lib/otp'

const RESEND_COOLDOWN = 45

export default function VerifyOtp() {
  const { session, profile, loading, profileLoading, verifyOtp, clearAuthError, authError } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  const routerState = location.state as { email?: string; purpose?: OtpPurpose; from?: string } | null
  const request = routerState?.email
    ? { email: routerState.email, purpose: routerState.purpose ?? 'login' }
    : readOtpRequest()
  const from = routerState?.from ?? null

  const [code, setCode] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000)
    return () => clearInterval(timer)
  }, [cooldown <= 0])

  if (!request) return <Navigate to="/login" replace />
  if (loading || (session && profileLoading)) return <LoadingScreen label="Restoring your session…" full />
  if (session) return <Navigate to={resolveAfterLogin(profile, from)} replace />

  const email = request.email
  const isSignupCode = request.purpose === 'signup'

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    clearAuthError()
    setFormError(null)
    setNotice(null)

    const token = code.trim()
    if (!/^\d{6}$/.test(token)) {
      setFormError('Enter the 6-digit code from your email.')
      return
    }

    setBusy(true)
    const { error, profile: next } = await verifyOtp(email, token)
    setBusy(false)

    if (error) {
      setFormError(error)
      return
    }

    clearOtpRequest()
    // Session is set; land the user on the right dashboard for their role.
    navigate(resolveAfterLogin(next, from), { replace: true })
  }

  async function handleResend() {
    setFormError(null)
    setNotice(null)

    const { error } = isSignupCode
      ? await supabase.auth.resend({ type: 'signup', email })
      : await supabase.auth.signInWithOtp({
          email,
          options: {
            shouldCreateUser: false,
            emailRedirectTo: `${window.location.origin}/login`,
          },
        })

    if (error) {
      setFormError(friendlyAuthError(error))
      return
    }
    stashOtpRequest({ email, purpose: isSignupCode ? 'signup' : 'login' })
    setNotice(`We sent a new code to ${email}.`)
    setCooldown(RESEND_COOLDOWN)
  }

  function changeEmail() {
    clearOtpRequest()
    navigate('/login', { replace: true })
  }

  return (
    <AuthLayout>
      <h1>Enter your code</h1>
      <p className="auth-sub">
        We sent a 6-digit code to <b>{email}</b>. It expires shortly — enter it below to continue.
      </p>

      {formError && (
        <div className="auth-alert error" role="alert">
          <CircleAlert size={16} />
          <span>{formError}</span>
        </div>
      )}

      {authError && !formError && (
        <div className="auth-alert error" role="alert">
          <CircleAlert size={16} />
          <span>{authError}</span>
        </div>
      )}

      {notice && (
        <div className="auth-alert success" role="status">
          <Mail size={16} />
          <span>{notice}</span>
        </div>
      )}

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label htmlFor="otp-code">Verification code</label>
          <input
            id="otp-code"
            className={`input otp-input${formError && !/^\d{6}$/.test(code) ? ' invalid' : ''}`}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            placeholder="000000"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            aria-invalid={Boolean(formError)}
            autoFocus
          />
          <p className="field-hint">Open the email and type the code, or tap the magic link inside it.</p>
        </div>

        <button className="button button-primary full" type="submit" disabled={busy || code.length !== 6}>
          {busy ? <span className="spinner" aria-hidden="true" /> : <KeyRound size={15} />}
          {busy ? 'Verifying…' : 'Verify code'}
        </button>
      </form>

      <div className="auth-links">
        <button className="text-button" type="button" onClick={handleResend} disabled={cooldown > 0}>
          <RotateCcw size={14} />
          {cooldown > 0 ? `Resend code (${cooldown}s)` : 'Resend code'}
        </button>
        <button className="text-button" type="button" onClick={changeEmail}>
          <ArrowLeft size={14} /> Use a different email
        </button>
      </div>

      <div className="auth-links">
        <span>
          {isSignupCode ? 'Confirmed already? ' : 'No account yet? '}
          {isSignupCode ? <Link to="/login">Log in</Link> : <Link to="/signup">Create an account</Link>}
        </span>
        <Link to="/login">Back to login</Link>
      </div>
    </AuthLayout>
  )
}
