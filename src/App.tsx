import { Routes, Route } from 'react-router-dom'
import Layout from './components/Layout'
import Home from './pages/Home'
import FindPG from './pages/FindPG'
import PGDetails from './pages/PGDetails'
import Student from './pages/Student'
import Resident from './pages/Resident'
import Owner from './pages/Owner'
export default function App(){return <Routes><Route element={<Layout/>}><Route path="/" element={<Home/>}/><Route path="/find" element={<FindPG/>}/><Route path="/pg/:id" element={<PGDetails/>}/><Route path="/student" element={<Student/>}/><Route path="/resident" element={<Resident/>}/><Route path="/owner" element={<Owner/>}/></Route></Routes>}