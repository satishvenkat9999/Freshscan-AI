import React from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { History as HistoryIcon, Home as HomeIcon, Leaf, LogIn, LogOut, ScanLine } from 'lucide-react'
import { useAuth } from '../hooks/useAuth'

function navClass({ isActive }) {
  return `nav-pill${isActive ? ' active' : ''}`
}

export function Navbar() {
  const { user, signOut } = useAuth()
  const location = useLocation()
  const authState = { from: location.pathname }

  return (
    <header className="topbar no-print">
      <div className="topbar-inner">
        <Link to="/" className="brand" aria-label="FreshScan home">
          <div className="brand-mark" aria-hidden="true"><Leaf /></div>
          <span>Fresh<span>Scan</span></span>
        </Link>

        <nav className="nav-pills" aria-label="Primary navigation">
          <NavLink to="/" end className={navClass}>Home</NavLink>
          <NavLink to="/scan" className={navClass}>Inspect</NavLink>
          <NavLink to="/history" className={navClass}>History</NavLink>
        </nav>

        <div className="topbar-right">
          {user ? (
            <>
              <span className="nav-user-pill" title={user.email}>{user.email}</span>
              <button type="button" className="btn btn-secondary btn-sm btn-pill" onClick={signOut} aria-label="Sign Out">
                <LogOut size={15} /> Sign Out
              </button>
            </>
          ) : (
            <Link to="/auth" state={authState} className="btn btn-primary btn-sm btn-pill nav-signin">
              <LogIn size={15} /> Sign In
            </Link>
          )}
        </div>
      </div>
    </header>
  )
}

export function MobileNav() {
  return (
    <nav className="mobile-nav no-print" aria-label="Mobile navigation">
      <NavLink to="/" end className={navClass}><HomeIcon /><span>Home</span></NavLink>
      <NavLink to="/scan" className={navClass}><ScanLine /><span>Inspect</span></NavLink>
      <NavLink to="/history" className={navClass}><HistoryIcon /><span>History</span></NavLink>
    </nav>
  )
}
