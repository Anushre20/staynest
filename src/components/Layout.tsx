import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import Topbar from './Topbar'
const titles:Record<string,string>={'/':'Welcome to StayNest','/find':'Find your next home','/pg/pg1':'Property details','/pg/pg2':'Property details','/pg/pg3':'Property details','/pg/pg4':'Property details','/student':'Your student profile','/resident':'Your PG, made easier','/owner':'PG owner workspace','/owner/apply':'Owner onboarding','/owner/listings/new':'Add new PG'}
const titleFor=(path:string)=>titles[path]||(path==='/owner/listings/new'?'Add new PG':path.startsWith('/owner/listings/')?'Edit property':'StayNest')
export default function Layout(){const loc=useLocation();return <div className="app-shell"><Sidebar/><main className="main-area"><Topbar title={titleFor(loc.pathname)}/><div className="page-wrap"><Outlet/></div></main></div>}