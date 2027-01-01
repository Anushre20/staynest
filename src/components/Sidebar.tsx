import { NavLink } from 'react-router-dom'
import { Home, Search, UserRound, Building2, Bell, WashingMachine, Utensils, Wrench, PackageSearch, BedDouble, LayoutDashboard, BadgeCheck } from 'lucide-react'
import { useAuth, isOwner } from '../context/AuthContext'

const links = [
  { to:'/', label:'Home', icon:Home },
  { to:'/find', label:'Find a PG', icon:Search },
  { to:'/student', label:'Student profile', icon:UserRound },
  { to:'/resident', label:'Resident dashboard', icon:Bell },
  { to:'/owner', label:'Owner dashboard', icon:Building2 },
]
export default function Sidebar() {
  const { profile, loading } = useAuth()
  return <aside className="sidebar">
    <div className="brand"><span className="brand-mark">S</span><span>stay<span className="brand-accent">nest</span></span></div>
    <p className="side-label">WORKSPACE</p>
    {links.map(({to,label,icon:Icon})=><NavLink key={to} to={to} className={({isActive})=>`nav-link ${isActive?'active':''}`}><Icon size={18}/>{label}</NavLink>)}
    {!loading && !isOwner(profile) && (
      <NavLink to="/owner/apply" className={({isActive})=>`nav-link nav-link-owner ${isActive?'active':''}`}>
        <BadgeCheck size={18}/>Become an owner
      </NavLink>
    )}
    <div className="side-bottom"><div className="help-card"><div className="help-icon">✦</div><b>Need a little help?</b><p>Find your next home with confidence.</p><button className="text-button" onClick={()=>alert('Help center demo')}>Visit help center →</button></div><small>STAYNEST · DEMO VERSION</small></div>
  </aside>
}