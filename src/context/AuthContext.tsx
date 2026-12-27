import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'

export type AccountIntent = 'seeker' | 'owner'

/** Row from the existing `profiles` table (created by the signup trigger). */
export type Profile = {
  id: string
  full_name?: string | null
  name?: string | null
  email?: string | null
  user_type?: string | null
  avatar_url?: string | null
  created_at?: string
  [key: string]: unknown
}

/** The seeker dashboard. Change this constant to relocate seeker redirects. */
export const SEEKER_DASHBOARD = '/student'
export const OWNER_DASHBOARD = '/owner'

export function isOwner(profile: Profile | null | undefined): boolean {
  return String(profile?.user_type ?? '').toLowerCase() === 'owner'
}

/** Where a signed-in user should land by default. */
export function dashboardFor(profile: Profile | null | undefined): string {
  return isOwner(profile) ? OWNER_DASHBOARD : SEEKER_DASHBOARD
}

/**
 * Target route after a successful login/verification.
 * Honours the page the user was bounced from, but never sends a
 * non-owner to the owner workspace (and never a seeker away from it).
 */
export function resolveAfterLogin(profile: Profile | null | undefined, from?: string | null): string {
  if (!from) return dashboardFor(profile)
  if (from === OWNER_DASHBOARD) return isOwner(profile) ? OWNER_DASHBOARD : SEEKER_DASHBOARD
  return from
}

/** Turn raw Supabase auth errors into friendly, actionable copy. */
export function friendlyAuthError(err: unknown): string {
  const e = (err ?? {}) as { message?: string; code?: string; error_description?: string }
  const code = String(e.code ?? '').toLowerCase()
  const message = `${e.error_description ?? ''} ${e.message ?? ''}`.toLowerCase()

  if (code === 'invalid_credentials' || message.includes('invalid login credentials')) {
    return "That email and password don't match our records. Check your details and try again."
  }
  if (code === 'email_not_confirmed' || message.includes('email not confirmed')) {
    return 'Please confirm your email first. Open the link we sent you, then log in.'
  }
  if (code === 'user_already_exists' || message.includes('already registered')) {
    return 'An account with this email already exists. Try logging in instead.'
  }
  if (code === 'user_not_found' || message.includes('user not found')) {
    return "We couldn't find an account for that email. Create one first, then try again."
  }
  if (code === 'weak_password' || message.includes('password should')) {
    return 'Please choose a stronger password of at least 8 characters.'
  }
  if (code === 'over_email_send_rate_limit' || message.includes('rate limit') || message.includes('too many') || message.includes('for security purposes')) {
    return 'Too many attempts. Please wait a minute and try again.'
  }
  if (code === 'otp_expired' || message.includes('expired')) {
    return 'That code or link has expired. Request a new one and try again.'
  }
  if (code === 'session_expired' || code === 'refresh_token_not_found' || message.includes('refresh token')) {
    return 'Your session has expired. Please log in again.'
  }
  if (message.includes('network') || message.includes('failed to fetch') || message.includes('fetch')) {
    return 'Network error. Check your connection and try again.'
  }
  if (message.includes('signup') && message.includes('disabled')) {
    return 'Signup is currently disabled. Please contact support.'
  }
  return e.message || 'Something went wrong. Please try again.'
}

/**
 * Reads auth errors returned in the URL hash (expired magic links, denied
 * callbacks) and clears them from the address bar so refreshes are clean.
 */
function readHashAuthError(): string | null {
  if (typeof window === 'undefined') return null
  const raw = window.location.hash
  if (!raw || raw.length < 2) return null

  const params = new URLSearchParams(raw.slice(1))
  const code = params.get('error_code') || params.get('error')
  if (!code) return null

  const description = params.get('error_description') || ''
  ;['error', 'error_code', 'error_description'].forEach((key) => params.delete(key))
  const rest = params.toString()
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${window.location.search}${rest ? `#${rest}` : ''}`,
  )

  if (code === 'otp_expired' || description.toLowerCase().includes('expired')) {
    return 'This login link or code has expired. Request a new one and try again.'
  }
  if (code === 'access_denied') {
    return description || 'This login link was denied. Please request a new one.'
  }
  return description || 'We could not complete that login. Please try again.'
}

/**
 * Captured exactly once at module load (before React renders) so StrictMode
 * re-renders and remounts can't lose the error after it's stripped from the URL.
 */
const initialAuthError = readHashAuthError()

type SignUpInput = { email: string; password: string; fullName: string; intent: AccountIntent }
type Result = { error: string | null }
type SignInResult = Result & { profile: Profile | null }
type SignUpResult = Result & { needsConfirmation: boolean }
type ProfileUpdateResult = Result & { profile: Profile | null }

/** Columns a user may edit on their own profile row. Deliberately excludes
 *  `id`, `email`, `user_type` and any other role/ownership column — the
 *  client can never grant itself privileges or touch another user's row. */
const EDITABLE_PROFILE_COLUMNS = [
  'full_name',
  'phone',
  'education',
  'college',
  'city',
  'move_in_date',
] as const

type AuthContextValue = {
  session: Session | null
  user: User | null
  profile: Profile | null
  /** True until the initial session + profile hydration finishes. */
  loading: boolean
  /** True while a profile fetch for the current user is in flight. */
  profileLoading: boolean
  /** Set when the last profile fetch failed (network / RLS error). */
  profileError: string | null
  /** True when the read succeeded but returned no row (missing profile). */
  profileMissing: boolean
  /** Error surfaced from an auth callback (e.g. expired magic link). */
  authError: string | null
  clearAuthError: () => void
  signUp: (input: SignUpInput) => Promise<SignUpResult>
  signInWithPassword: (email: string, password: string) => Promise<SignInResult>
  sendLoginOtp: (email: string) => Promise<Result>
  sendMagicLink: (email: string) => Promise<Result>
  verifyOtp: (email: string, code: string) => Promise<SignInResult>
  signOut: () => Promise<void>
  refreshProfile: () => Promise<Profile | null>
  /** Update editable columns on the signed-in user's own `profiles` row. */
  updateProfile: (patch: Record<string, string | null>) => Promise<ProfileUpdateResult>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [profileLoading, setProfileLoading] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [profileMissing, setProfileMissing] = useState(false)
  const [authError, setAuthError] = useState<string | null>(() => initialAuthError)
  /** Monotonic token so a slow response for a previous account can never
   *  overwrite the profile of the account that is signed in now. */
  const profileRequestRef = useRef(0)

  const loadProfile = useCallback(async (userId: string): Promise<Profile | null> => {
    const requestId = ++profileRequestRef.current
    setProfileLoading(true)
    setProfileError(null) // a retry clears the previous failure immediately
    setProfileMissing(false)
    // Never keep another account's row on screen while this user's loads.
    setProfile((prev) => (prev && prev.id === userId ? prev : null))
    try {
      // The signup trigger already creates this row — we only read it here.
      const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
      if (requestId !== profileRequestRef.current) return null // superseded (logout / account switch)
      if (error) {
        // Keep the server's real message so the UI can show what actually failed.
        console.warn('Unable to load profile:', error.message)
        const detail = error.code ? `${error.code}: ${error.message}` : error.message
        setProfileError(`We couldn't load your profile details. (${detail})`)
        return null
      }
      if (!data) {
        // The query succeeded but returned zero rows: the profile row is
        // missing (or hidden by RLS). This is NOT a silent success and NOT
        // an error — it is tracked separately so the UI can offer recovery
        // instead of leaving a permanently disabled button behind.
        setProfile(null)
        setProfileMissing(true)
        return null
      }
      const next = data as Profile
      setProfile(next)
      setProfileError(null)
      setProfileMissing(false)
      return next
    } finally {
      if (requestId === profileRequestRef.current) setProfileLoading(false)
    }
  }, [])

  // Restore the persisted session on refresh + subscribe to auth changes.
  useEffect(() => {
    let active = true

    ;(async () => {
      const { data } = await supabase.auth.getSession()
      if (!active) return
      setSession(data.session)
      if (data.session?.user) await loadProfile(data.session.user.id)
      if (active) setLoading(false)
    })()

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      if (next?.user) {
        void loadProfile(next.user.id)
      } else {
        // Signed out: drop any in-flight fetch and clear the previous user's data.
        profileRequestRef.current++
        setProfile(null)
        setProfileError(null)
        setProfileMissing(false)
        setProfileLoading(false)
      }
    })

    return () => {
      active = false
      subscription.subscription.unsubscribe()
    }
  }, [loadProfile])

  const signUp = useCallback(
    async ({ email, password, fullName, intent }: SignUpInput): Promise<SignUpResult> => {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          // The DB trigger creates the profile from metadata with the
          // default `seeker` type. We deliberately never send `user_type`
          // so a client cannot grant itself the owner role.
          data: { full_name: fullName.trim(), account_intent: intent },
          emailRedirectTo: `${window.location.origin}/login`,
        },
      })
      if (error) return { error: friendlyAuthError(error), needsConfirmation: false }

      if (data.session?.user) {
        await loadProfile(data.session.user.id)
        return { error: null, needsConfirmation: false }
      }
      // Email confirmation is enabled: no session until the user confirms.
      return { error: null, needsConfirmation: true }
    },
    [loadProfile],
  )

  const signInWithPassword = useCallback(
    async (email: string, password: string): Promise<SignInResult> => {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      })
      if (error) return { error: friendlyAuthError(error), profile: null }
      const next = data.user ? await loadProfile(data.user.id) : null
      return { error: null, profile: next }
    },
    [loadProfile],
  )

  const sendLoginOtp = useCallback(async (email: string): Promise<Result> => {
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        shouldCreateUser: false,
        emailRedirectTo: `${window.location.origin}/login`,
      },
    })
    return { error: error ? friendlyAuthError(error) : null }
  }, [])

  const sendMagicLink = useCallback(async (email: string): Promise<Result> => {
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        shouldCreateUser: false,
        // Magic links return here; the login page redirects signed-in
        // users to their dashboard.
        emailRedirectTo: `${window.location.origin}/login`,
      },
    })
    return { error: error ? friendlyAuthError(error) : null }
  }, [])

  const verifyOtp = useCallback(
    async (email: string, code: string): Promise<SignInResult> => {
      const trimmedEmail = email.trim()
      const token = code.trim()

      // `email` covers sign-in codes from signInWithOtp; `signup` covers the
      // confirmation code from the signup email (email confirmation is on).
      let { data, error } = await supabase.auth.verifyOtp({ email: trimmedEmail, token, type: 'email' })
      if (error) {
        ;({ data, error } = await supabase.auth.verifyOtp({ email: trimmedEmail, token, type: 'signup' }))
      }
      if (error) return { error: friendlyAuthError(error), profile: null }

      const next = data.session?.user ? await loadProfile(data.session.user.id) : null
      return { error: null, profile: next }
    },
    [loadProfile],
  )

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut()
    if (error) console.warn('Sign out error:', error.message)
    profileRequestRef.current++ // invalidate any in-flight profile fetch
    setSession(null)
    setProfile(null)
    setProfileError(null)
    setProfileMissing(false)
    setProfileLoading(false)
  }, [])

  const refreshProfile = useCallback(async (): Promise<Profile | null> => {
    const userId = session?.user?.id
    if (!userId) return null
    return loadProfile(userId)
  }, [session, loadProfile])

  const updateProfile = useCallback(
    async (patch: Record<string, string | null>): Promise<ProfileUpdateResult> => {
      const userId = session?.user?.id
      if (!userId) return { error: 'Your session has expired. Please log in again.', profile: null }

      // Whitelist the incoming patch — anything not on this list is dropped,
      // so `user_type` (or any other column) can never be written from here.
      const allowed = new Set<string>(EDITABLE_PROFILE_COLUMNS)
      const values: Record<string, string | null> = {}
      for (const [key, value] of Object.entries(patch)) {
        if (allowed.has(key)) values[key] = typeof value === 'string' ? value.trim() : null
      }
      if (Object.keys(values).length === 0) return { error: null, profile }

      // Update only the caller's own row; RLS enforces the same rule
      // server-side. `.select()` returns the refreshed row so every
      // consumer (topbar, card) sees the new values immediately.
      const { data, error } = await supabase
        .from('profiles')
        .update(values)
        .eq('id', userId)
        .select()
        .maybeSingle()

      if (error) {
        console.warn('Unable to update profile:', error.message)
        return { error: "We couldn't save your changes. Please try again.", profile: null }
      }
      if (!data) {
        // Zero rows updated: the row is missing or RLS blocked the write.
        return { error: "We couldn't save your changes — your profile row couldn't be updated.", profile: null }
      }

      const next = data as Profile
      setProfile(next)
      setProfileError(null)
      setProfileMissing(false)
      return { error: null, profile: next }
    },
    [session, profile],
  )

  const value: AuthContextValue = {
    session,
    user: session?.user ?? null,
    profile,
    loading,
    profileLoading,
    profileError,
    profileMissing,
    authError,
    clearAuthError: () => setAuthError(null),
    signUp,
    signInWithPassword,
    sendLoginOtp,
    sendMagicLink,
    verifyOtp,
    signOut,
    refreshProfile,
    updateProfile,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside an <AuthProvider>.')
  return ctx
}
