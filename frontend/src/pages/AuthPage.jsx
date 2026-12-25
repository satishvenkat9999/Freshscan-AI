import React, { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import axios from 'axios'
import { ArrowLeft, Leaf, Loader2, LogIn, UserPlus } from 'lucide-react'
import { useAuth } from '../hooks/useAuth'

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

export default function AuthPage() {
  const { user, signIn } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const requestedTarget = location.state?.from || searchParams.get('next') || ''
  const target = String(requestedTarget).startsWith('/history') ? '/history' : '/scan'

  useEffect(() => {
    if (user) navigate(target, { replace: true })
  }, [navigate, target, user])

  function switchMode(nextMode) {
    setMode(nextMode)
    setError(null)
  }

  async function submit(event) {
    event.preventDefault()
    const normalizedEmail = email.trim()
    if (!normalizedEmail) {
      setError('Enter your email address.')
      return
    }
    if (!isValidEmail(normalizedEmail)) {
      setError('Enter a valid email address.')
      return
    }
    if (!password) {
      setError('Enter your password.')
      return
    }
    if (mode === 'register' && password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }

    const apiUrl = import.meta.env.VITE_API_URL
    if (!apiUrl) {
      setError('Backend URL is not configured. Set VITE_API_URL in frontend/.env.')
      return
    }

    setBusy(true)
    setError(null)
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register'
      const response = await axios.post(`${apiUrl}${endpoint}`, { email: normalizedEmail, password })
      signIn(response.data.token, response.data.user)
      setPassword('')
      navigate(target, { replace: true })
    } catch (err) {
      setError(err.response?.data?.error || 'Authentication failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-page">
      <Link to="/" className="auth-back">
        <ArrowLeft /> Back to home
      </Link>

      <section className="card auth-card" aria-label="FreshScan account">
        <div className="auth-brand">
          <span className="brand-mark"><Leaf /></span>
          <div>
            <span className="eyebrow">FreshScan account</span>
            <h1>{mode === 'login' ? 'Welcome back.' : 'Create your account.'}</h1>
          </div>
        </div>
        <p className="auth-lede">
          {mode === 'login'
            ? 'Sign in to save reports, reopen scan history, and keep your inspections private.'
            : 'Create an account to keep a private inspection archive across sessions and devices.'}
        </p>

        <div className="segmented auth-segmented" role="group" aria-label="Authentication mode">
          <button
            type="button"
            className={`segmented-btn${mode === 'login' ? ' active' : ''}`}
            onClick={() => switchMode('login')}
            aria-pressed={mode === 'login'}
          >
            <LogIn /> Sign In
          </button>
          <button
            type="button"
            className={`segmented-btn${mode === 'register' ? ' active' : ''}`}
            onClick={() => switchMode('register')}
            aria-pressed={mode === 'register'}
          >
            <UserPlus /> Create Account
          </button>
        </div>

        <form className="auth-page-form" onSubmit={submit} noValidate>
          <label className="auth-field">
            <span>Email</span>
            <input
              className="field"
              aria-label="Email"
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={event => setEmail(event.target.value)}
              autoComplete="email"
            />
          </label>
          <label className="auth-field">
            <span>Password</span>
            <input
              className="field"
              aria-label="Password"
              type="password"
              placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
              value={password}
              onChange={event => setPassword(event.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </label>

          {error && <p role="alert" className="feedback feedback-error auth-error">{error}</p>}

          <button type="submit" className="btn btn-primary btn-block auth-submit" disabled={busy}>
            {busy
              ? <><Loader2 className="spinner" /> Please wait…</>
              : mode === 'login'
                ? <><LogIn /> Sign In</>
                : <><UserPlus /> Create Account</>}
          </button>
        </form>

        <p className="auth-note">
          Guest scanning stays open. Sign in only to save your private history.
        </p>
      </section>
    </div>
  )
}
