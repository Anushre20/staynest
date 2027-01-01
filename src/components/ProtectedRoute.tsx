import type { ReactNode } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { ShieldAlert, RefreshCw, Building2 } from 'lucide-react'
import { useAuth, isOwner, OWNER_DASHBOARD, SEEKER_DASHBOARD } from '../context/AuthContext'
import LoadingScreen from './LoadingScreen'

/** Blocks private dashboards until a session exists. */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth()
  const location = useLocation()

  if (loading) return <LoadingScreen label="Checking your session…" full />

  if (!session) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    )
  }

  return <>{children}</>
}

/**
 * Owner workspace: only users whose `profiles.user_type` is `owner`
 * may enter. Everyone else gets a friendly, non-blocking explanation.
 */
export function OwnerRoute({ children }: { children: ReactNode }) {
  const { session, profile, loading, profileLoading, refreshProfile } = useAuth()
  const location = useLocation()

  if (loading || profileLoading) return <LoadingScreen label="Verifying your access…" full />

  if (!session) {
    return <Navigate to="/login" replace state={{ from: OWNER_DASHBOARD }} />
  }

  if (isOwner(profile)) return <>{children}</>

  return (
    <div className="stack-lg">
      <section className="panel access-denied">
        <div className="service-icon orange"><ShieldAlert /></div>
        <h1>Owner access required</h1>
        <p>
          {profile
            ? 'This workspace is only available to verified PG owners. Apply for owner access below — our team verifies your PG, and your account stays a seeker profile until approval.'
            : "We couldn't verify your access right now. Check your connection and try again — your role is read securely from your StayNest profile."}
        </p>
        <div className="denied-actions">
          <Link className="button button-primary" to="/owner/apply">
            <Building2 size={15} /> Apply for owner access
          </Link>
          <Link className="button button-outline" to={SEEKER_DASHBOARD}>Go to my dashboard</Link>
          <button className="text-button" onClick={() => void refreshProfile()}>
            <RefreshCw size={15} /> Re-check access
          </button>
        </div>
      </section>
    </div>
  )
}
