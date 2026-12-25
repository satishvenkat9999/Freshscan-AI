import React, { useState } from 'react'
import axios from 'axios'
import { LogIn, LogOut, UserPlus } from 'lucide-react'
import { clearToken, setToken } from '../auth'

export default function AuthControls({ apiUrl, user, onAuthChange }) {
  const [showForm, setShowForm] = useState(false)
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit(event) {
    event.preventDefault()
    if (!apiUrl) return
    setBusy(true)
    setError(null)
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register'
      const response = await axios.post(`${apiUrl}${endpoint}`, { email, password })
      setToken(response.data.token)
      onAuthChange(response.data.user)
      setShowForm(false)
      setPassword('')
    } catch (err) {
      setError(err.response?.data?.error || 'Authentication failed.')
    } finally {
      setBusy(false)
    }
  }

  function signOut() {
    clearToken()
    onAuthChange(null)
    setError(null)
  }

  if (user) {
    return (
      <div className="auth-row">
        <span className="auth-email" title={user.email}>{user.email}</span>
        <button
          type="button"
          className="btn btn-secondary btn-sm btn-pill"
          onClick={signOut}
          aria-label="Sign Out"
        >
          <LogOut size={15} /> Sign Out
        </button>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}>
      <button
        type="button"
        className="btn btn-secondary btn-sm btn-pill"
        onClick={() => setShowForm(value => !value)}
        aria-expanded={showForm}
      >
        <LogIn size={15} /> Sign In
      </button>

      {showForm && (
        <form onSubmit={submit} className="auth-form">
          <input
            className="field"
            aria-label="Account email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={event => setEmail(event.target.value)}
            autoComplete="email"
          />
          <input
            className="field"
            aria-label="Account password"
            type="password"
            placeholder="Password (8+ chars)"
            value={password}
            onChange={event => setPassword(event.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          />
          <div className="auth-form-actions">
            <button type="submit" disabled={busy} className="btn btn-primary btn-sm">
              {mode === 'login' ? <><LogIn size={15} /> Sign In</> : <><UserPlus size={15} /> Register</>}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setMode(current => (current === 'login' ? 'register' : 'login'))}
            >
              {mode === 'login' ? 'Need an account? Register' : 'Have an account? Sign in'}
            </button>
          </div>
          {error && <p role="alert" className="error-text" style={{ width: '100%', margin: 0 }}>{error}</p>}
        </form>
      )}
    </div>
  )
}
