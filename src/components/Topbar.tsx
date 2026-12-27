import { Link, useNavigate } from 'react-router-dom'
import { Bell, Search, Menu, LogOut } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

export default function Topbar({ title }: { title: string }) {
  const { session, profile, loading, signOut } = useAuth()
  const navigate = useNavigate()

  const displayName = (profile?.full_name || profile?.name || session?.user?.email || '').trim()
  const initials = displayName
    ? displayName.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
    : 'SN'

  async function handleLogout() {
    await signOut()
    navigate('/login', { replace: true })
  }

  return (
    <header className="topbar">
      <div className="mobile-brand"><Menu size={19}/> StayNest</div>
      <div className="top-title">{title}</div>
      <div className="top-actions">
        <button className="icon-button" aria-label="Search" onClick={()=>location.href='/find'}><Search size={18}/></button>
        <button className="icon-button notification-button" aria-label="Notifications" onClick={()=>location.href='/resident'}><Bell size={18}/><i/></button>
        {!loading && session ? (
          <>
            <span className="top-user" title={session.user?.email}>{displayName || 'Account'}</span>
            <button className="icon-button" aria-label="Log out" title="Log out" onClick={handleLogout}><LogOut size={17}/></button>
            <div className="avatar" title={session.user?.email}>{initials}</div>
          </>
        ) : (
          !loading && <Link className="button button-primary" to="/login">Log in</Link>
        )}
      </div>
    </header>
  )
}
