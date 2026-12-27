import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ShieldCheck, Search, Users } from 'lucide-react'

/**
 * Shared shell for Login / Signup / OTP pages: StayNest brand, gradient
 * panel and a centred card that matches the existing design system.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page">
      <aside className="auth-aside">
        <Link to="/" className="auth-brand">
          <span className="brand-mark">S</span>
          <span>stay<span className="auth-brand-accent">nest</span></span>
        </Link>

        <div className="auth-aside-copy">
          <p className="auth-eyebrow">PG DISCOVERY &amp; MANAGEMENT</p>
          <h2>Find a place.<br /><span>Feel at home.</span></h2>
          <p>Search trusted PGs, track your applications and manage everyday living — all from one secure StayNest account.</p>
          <ul className="auth-points">
            <li><ShieldCheck size={16} /> Verified listings and residents</li>
            <li><Search size={16} /> Compare PGs by city, college and budget</li>
            <li><Users size={16} /> One account for seekers and owners</li>
          </ul>
        </div>

        <small className="auth-aside-foot">STAYNEST · SECURE SIGN-IN</small>
      </aside>

      <main className="auth-main">
        <div className="auth-card">
          <Link to="/" className="auth-brand auth-mobile-brand">
            <span className="brand-mark">S</span>
            <span>stay<span className="auth-brand-accent">nest</span></span>
          </Link>
          {children}
        </div>
        <p className="auth-legal">Protected by Supabase Auth. Never share your password with anyone.</p>
      </main>
    </div>
  )
}
