import React from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { MobileNav, Navbar } from './components/Navbar'
import AuthProvider from './context/AuthProvider'
import DebugProvider from './context/DebugProvider'
import HomePage from './pages/HomePage'
import ScanPage from './pages/ScanPage'
import HistoryPage from './pages/HistoryPage'
import AuthPage from './pages/AuthPage'
import './index.css'

function AppLayout() {
  const location = useLocation()

  return (
    <div className="app-frame">
      <Navbar />
      <main className="app-main">
        <div className="route-view" key={location.pathname}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/scan" element={<ScanPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/auth" element={<AuthPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
      <MobileNav />
    </div>
  )
}

export default function App() {
  const apiUrl = import.meta.env.VITE_API_URL || null

  return (
    <AuthProvider apiUrl={apiUrl}>
      <DebugProvider>
        <AppLayout />
      </DebugProvider>
    </AuthProvider>
  )
}
