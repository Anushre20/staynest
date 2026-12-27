import { Bell, Search, Menu } from 'lucide-react'
export default function Topbar({title}:{title:string}) {
  return <header className="topbar"><div className="mobile-brand"><Menu size={19}/> StayNest</div><div className="top-title">{title}</div><div className="top-actions"><button className="icon-button" aria-label="Search" onClick={()=>location.href='/find'}><Search size={18}/></button><button className="icon-button notification-button" aria-label="Notifications" onClick={()=>location.href='/resident'}><Bell size={18}/><i/></button><div className="avatar">AS</div></div></header>
}