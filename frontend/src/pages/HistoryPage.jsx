import React, { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import axios from 'axios'
import {
  Activity, CalendarClock, History as HistoryIcon, Leaf, Loader2, LogIn,
  RefreshCw, Search, Trash2, X
} from 'lucide-react'
import InspectionReport from '../components/InspectionReport'
import { authHeaders } from '../auth'
import { useAuth } from '../hooks/useAuth'

function buildParams(query = '', status = '') {
  const params = { limit: 50 }
  if (query.trim()) params.q = query.trim()
  if (status) params.status = status
  return params
}

function formatDate(value) {
  if (!value) return '—'
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString()
}

function statusClass(status) {
  switch (status?.toUpperCase()) {
    case 'FRESH': return 'fresh'
    case 'ROTTEN': return 'rotten'
    case 'BORDERLINE': return 'borderline'
    default: return 'neutral'
  }
}

export default function HistoryPage() {
  const { user, restoring } = useAuth()
  const apiUrl = import.meta.env.VITE_API_URL ?? ''
  const [scans, setScans] = useState([])
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [selected, setSelected] = useState(null)
  const [details, setDetails] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const loadHistory = useCallback(async params => {
    if (apiUrl === undefined || apiUrl === null || !user) return
    setLoading(true)
    setError(null)
    try {
      const response = await axios.get(`${apiUrl}/api/history`, { params, headers: authHeaders() })
      setScans(Array.isArray(response.data?.scans) ? response.data.scans : [])
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load scan history.')
      setScans([])
    } finally {
      setLoading(false)
    }
  }, [apiUrl, user])

  useEffect(() => {
    if (!user) {
      setScans([])
      setDetails(null)
      setSelected(null)
      return
    }
    loadHistory(buildParams())
  }, [loadHistory, user])

  function handleSearch(event) {
    event.preventDefault()
    loadHistory(buildParams(query, status))
  }

  function handleStatusChange(event) {
    const nextStatus = event.target.value
    setStatus(nextStatus)
    loadHistory(buildParams(query, nextStatus))
  }

  async function openDetails(scan) {
    if (apiUrl === undefined || apiUrl === null) return
    if (selected?.id === scan.id) {
      setSelected(null)
      setDetails(null)
      return
    }
    setSelected(scan)
    setDetails(null)
    setDetailLoading(true)
    setError(null)
    try {
      const response = await axios.get(`${apiUrl}/api/history/${scan.id}`, { headers: authHeaders() })
      setDetails(response.data)
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load scan details.')
    } finally {
      setDetailLoading(false)
    }
  }

  async function handleDelete(scan) {
    if (apiUrl === undefined || apiUrl === null) return
    setError(null)
    try {
      await axios.delete(`${apiUrl}/api/history/${scan.id}`, { headers: authHeaders() })
      setScans(current => current.filter(item => item.id !== scan.id))
      if (selected?.id === scan.id) {
        setSelected(null)
        setDetails(null)
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Could not delete the scan.')
    }
  }

  if (restoring) {
    return (
      <div className="history-page">
        <div className="history-loading-card card">
          <Loader2 className="spinner" />
          <span>Loading your account…</span>
        </div>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="history-page">
        <header className="page-heading">
          <div>
            <span className="eyebrow"><HistoryIcon /> Scan history</span>
            <h1>Your inspection archive.</h1>
            <p>Sign in to keep a private record of freshness reports across sessions and devices.</p>
          </div>
        </header>
        <section className="card history-empty history-auth-empty">
          <span className="history-empty-icon"><HistoryIcon /></span>
          <h2>History is private by design</h2>
          <p>Sign in to view saved scans, reopen full reports, and track how your produce is holding up.</p>
          <Link to="/auth" state={{ from: '/history' }} className="btn btn-primary">
            <LogIn /> Sign In
          </Link>
        </section>
      </div>
    )
  }

  const freshCount = scans.filter(scan => scan.status === 'FRESH').length
  const latestScan = scans[0]

  return (
    <div className="history-page">
      <header className="page-heading">
        <div>
          <span className="eyebrow"><HistoryIcon /> Scan history</span>
          <h1>Your inspection archive.</h1>
          <p>Signed in as <strong>{user.email}</strong>. Reopen any saved report for full details and actions.</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => loadHistory(buildParams(query, status))}>
          <RefreshCw size={16} /> Refresh
        </button>
      </header>

      <section className="history-stats" aria-label="History summary">
        <article className="stat-card card">
          <span className="stat-icon"><Activity /></span>
          <div>
            <span className="stat-label">Total Scans</span>
            <strong className="stat-value mono">{scans.length}</strong>
          </div>
        </article>
        <article className="stat-card card">
          <span className="stat-icon fresh"><Leaf /></span>
          <div>
            <span className="stat-label">Fresh Count</span>
            <strong className="stat-value mono">{freshCount}</strong>
          </div>
        </article>
        <article className="stat-card card stat-card-wide">
          <span className="stat-icon"><CalendarClock /></span>
          <div>
            <span className="stat-label">Latest Scan</span>
            <strong className="stat-value stat-value-small">{latestScan ? formatDate(latestScan.created_at) : 'No scans yet'}</strong>
          </div>
        </article>
      </section>

      <form onSubmit={handleSearch} className="card history-toolbar">
        <div className="history-search">
          <Search size={17} aria-hidden="true" />
          <input
            className="field"
            aria-label="Search produce name"
            placeholder="Search produce name"
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
        </div>
        <select
          className="field"
          aria-label="Filter by status"
          value={status}
          onChange={handleStatusChange}
        >
          <option value="">All statuses</option>
          <option value="FRESH">Fresh</option>
          <option value="BORDERLINE">Borderline</option>
          <option value="ROTTEN">Rotten</option>
        </select>
        <button type="submit" className="btn btn-primary btn-sm">
          <Search size={16} /> Search
        </button>
      </form>

      {error && <p role="alert" className="error-text history-error">{error}</p>}

      {loading && (
        <div className="history-loading-card card">
          <Loader2 className="spinner" />
          <span>Loading scan history…</span>
        </div>
      )}

      {!loading && scans.length === 0 && (
        <section className="card history-empty">
          <span className="history-empty-icon"><Leaf /></span>
          <h2>No scans yet</h2>
          <p>Run your first inspection and it will appear here automatically.</p>
          <Link to="/scan" className="btn btn-primary">Start a scan</Link>
        </section>
      )}

      {!loading && scans.length > 0 && (
        <section className="history-grid" aria-label="Saved scans">
          {scans.map(scan => {
            const isSelected = selected?.id === scan.id
            return (
              <article key={scan.id} className={`history-card card${isSelected ? ' selected' : ''}`}>
                <button
                  type="button"
                  className="history-card-body"
                  onClick={() => openDetails(scan)}
                  aria-expanded={isSelected}
                  aria-label={`View report for ${scan.item || 'unknown item'}`}
                >
                  <div className="history-card-top">
                    <span className="history-card-item">{scan.item || 'Unknown item'}</span>
                    <span className={`status-pill ${statusClass(scan.status)}`}>{scan.status || '—'}</span>
                  </div>
                  <div className="history-card-meta">
                    <span className="history-card-mode">{scan.mode || 'scan'}</span>
                    <span className="mono">{scan.confidence != null ? `${scan.confidence}%` : '—'}</span>
                    <span>{formatDate(scan.created_at)}</span>
                  </div>
                  <span className="history-card-cta">{isSelected ? 'Hide report' : 'Open full report'}</span>
                </button>
                <div className="history-card-actions">
                  <span className="mono history-card-id">#{scan.id}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-danger-ghost"
                    onClick={() => handleDelete(scan)}
                    aria-label={`Delete scan ${scan.id}`}
                  >
                    <Trash2 size={15} /> Delete
                  </button>
                </div>
              </article>
            )
          })}
        </section>
      )}

      {selected && (
        <section className="history-detail-panel" aria-label={`Scan ${selected.id} details`}>
          <div className="history-detail-head">
            <div>
              <span className="eyebrow"><HistoryIcon /> Saved scan</span>
              <h2>Scan #{selected.id} details</h2>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setSelected(null); setDetails(null) }}>
              <X size={16} /> Close
            </button>
          </div>
          {detailLoading && (
            <div className="history-loading-card card">
              <Loader2 className="spinner" />
              <span>Loading report details…</span>
            </div>
          )}
          {!detailLoading && details && (
            <InspectionReport
              result={details.result}
              timestamp={details.created_at}
              title={`Saved scan #${details.id}`}
            />
          )}
        </section>
      )}
    </div>
  )
}
