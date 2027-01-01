import { Routes, Route, Navigate } from 'react-router-dom'
import Layout from './components/Layout'
import { ProtectedRoute, OwnerRoute } from './components/ProtectedRoute'
import Home from './pages/Home'
import FindPG from './pages/FindPG'
import PGDetails from './pages/PGDetails'
import Student from './pages/Student'
import Resident from './pages/Resident'
import Owner from './pages/Owner'
import Login from './pages/auth/Login'
import Signup from './pages/auth/Signup'
import VerifyOtp from './pages/auth/VerifyOtp'
import OwnerApply from './pages/owner/OwnerApply'
import OwnerListingForm from './pages/owner/OwnerListingForm'

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        {/* Public */}
        <Route path="/" element={<Home />} />
        <Route path="/find" element={<FindPG />} />
        <Route path="/pg/:id" element={<PGDetails />} />
        {/* Private dashboards */}
        <Route path="/student" element={<ProtectedRoute><Student /></ProtectedRoute>} />
        <Route path="/resident" element={<ProtectedRoute><Resident /></ProtectedRoute>} />
        <Route path="/owner" element={<OwnerRoute><Owner /></OwnerRoute>} />
        <Route path="/owner/listings/new" element={<OwnerRoute><OwnerListingForm /></OwnerRoute>} />
        <Route path="/owner/listings/:id/edit" element={<OwnerRoute><OwnerListingForm /></OwnerRoute>} />
        <Route path="/owner/apply" element={<ProtectedRoute><OwnerApply /></ProtectedRoute>} />
      </Route>

      {/* Auth */}
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Signup />} />
      <Route path="/verify-otp" element={<VerifyOtp />} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
