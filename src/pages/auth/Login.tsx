import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Mail, Lock, ArrowRight, Sparkles, CircleAlert, KeyRound } from 'lucide-react'
import AuthLayout from '../../components/AuthLayout'
import LoadingScreen from '../../components/LoadingScreen'
import { useAuth, resolveAfterLogin } from '../../context/AuthContext'
import { stashOtpRequest } from '../../lib/otp'

const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())

export default function Login() {
  const { session, profile, loading, profileLoading, authError, clearAuthError, signInWithPassword, sendLoginOtp, sendMagicLink } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? null

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<'password' | 'code' | 'magic' | null>(null)

  if (loading || (session && profileLoading)) return <LoadingScreen label="Restoring your session…" full />
  if (session) return <Navigate to={resolveAfterLogin(profile, from)} replace />

  function validate(requirePassword: boolean) {
    const errors: { email?: string; password?: string } = {}
    if (!email.trim()) errors.email = 'Enter your email address.'
    else if (!isValidEmail(email)) errors.email = 'Enter a valid email address.'
    if (requirePassword && !password) errors.password = 'Enter your password.'
    setFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  async function handlePasswordLogin(event: FormEvent) {
    event.preventDefault()
    clearAuthError()
    setFormError(null)
    setNotice(null)
    if (!validate(true)) return

    setBusy('password')
    const { error } = await signInWithPassword(email, password)
    setBusy(null)
    if (error) {
      setFormError(error)
      return
    }
    // Session is set; the redirect above takes over.
  }

  async function handleSendCode() {
    clearAuthError()
    setFormError(null)
    setNotice(null)
    if (!validate(false)) return

    setBusy('code')
    const { error } = await sendLoginOtp(email)
    setBusy(null)
    if (error) {
      setFormError(error)
      return
    }
    stashOtpRequest({ email: email.trim(), purpose: 'login' })
    navigate('/verify-otp', { state: { email: email.trim(), purpose: 'login', from }, replace: true })
  }

  async function handleMagicLink() {
    clearAuthError()
    setFormError(null)
    setNotice(null)
    if (!validate(false)) return

    setBusy('magic')
    const { error } = await sendMagicLink(email)
    setBusy(null)
    if (error) {
      setFormError(error)
      return
    }
    setNotice(
      `If an account exists for ${email.trim()}, we've sent a magic link. Open it on this device to sign in — or use the 6-digit code from the same email.`,
    )
  }

  function goToCodeEntry() {
    if (!validate(false)) return
    stashOtpRequest({ email: email.trim(), purpose: 'login' })
    navigate('/verify-otp', { state: { email: email.trim(), purpose: 'login', from }, replace: true })
  }

  const error = formError ?? authError

  return (
    <AuthLayout>
      <h1>Welcome back</h1>
      <p className="auth-sub">Log in to discover PGs, manage applications and run your property.</p>

      {error && (
        <div className="auth-alert error" role="alert">
          <CircleAlert size={16} />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="auth-alert success" role="status">
          <Mail size={16} />
          <div>
            <b>Magic link sent</b>
            <p>{notice}</p>
          </div>
        </div>
      )}

      <form className="auth-form" onSubmit={handlePasswordLogin} noValidate>
        <div className="field">
          <label htmlFor="login-email">Email address</label>
          <input
            id="login-email"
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
          <label htmlFor="login-password">Password</label>
          <input
            id="login-password"
            className={`input${fieldErrors.password ? ' invalid' : ''}`}
            type="password"
            autoComplete="current-password"
            placeholder="Your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={Boolean(fieldErrors.password)}
          />
          {fieldErrors.password && <p className="field-error">{fieldErrors.password}</p>}
        </div>

        <button className="button button-primary full" type="submit" disabled={busy !== null}>
          {busy === 'password' ? <span className="spinner" aria-hidden="true" /> : <Lock size={15} />}
          {busy === 'password' ? 'Logging in…' : 'Log in'}
        </button>
      </form>

      <div className="auth-divider">or continue without a password</div>

      <div className="auth-actions">
        <button className="button button-outline" type="button" disabled={busy !== null} onClick={handleSendCode}>
          {busy === 'code' ? <span className="spinner dark" aria-hidden="true" /> : <KeyRound size={15} />}
          Email me a code
        </button>
        <button className="button button-outline" type="button" disabled={busy !== null} onClick={handleMagicLink}>
          {busy === 'magic' ? <span className="spinner dark" aria-hidden="true" /> : <Sparkles size={15} />}
          Send magic link
        </button>
      </div>

      {notice && (
        <button className="text-button" type="button" onClick={goToCodeEntry}>
          Enter the 6-digit code instead <ArrowRight size={15} />
        </button>
      )}

      <div className="auth-links">
        <span>New to StayNest? <Link to="/signup">Create an account</Link></span>
        <button className="text-button" type="button" onClick={goToCodeEntry}>
          Have a code? Verify it <ArrowRight size={14} />
        </button>
      </div>
    </AuthLayout>
  )
}
