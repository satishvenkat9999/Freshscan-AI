import React, { useCallback, useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { ChevronDown, ChevronUp, History, RefreshCw, Search, Trash2 } from 'lucide-react'
import { authHeaders } from '../auth'
import ReportActions from './ReportActions'

function buildParams(query, status) {
  const params = { limit: 50 }
  if (query.trim()) params.q = query.trim()
  if (status) params.status = status
  return params
}

function formatDate(value) {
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

export default function ScanHistory({ apiUrl, user, refreshToken = 0 }) {
  const [open, setOpen] = useState(false)
  const [scans, setScans] = useState([])
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [details, setDetails] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const filtersRef = useRef({ query: '', status: '' })
  filtersRef.current = { query, status }

  const fetchHistory = useCallback(async (params) => {
    if (!apiUrl) return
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
  }, [apiUrl])

  useEffect(() => {
    if (!open || !user) return
    const filters = filtersRef.current
    fetchHistory(buildParams(filters.query, filters.status))
  }, [open, user, refreshToken, fetchHistory])

  function handleSearch(event) {
    event.preventDefault()
    fetchHistory(buildParams(query, status))
  }

  function handleStatusChange(event) {
    const nextStatus = event.target.value
    setStatus(nextStatus)
    fetchHistory(buildParams(query, nextStatus))
  }

  async function openDetails(scan) {
    if (!apiUrl) return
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
    if (!apiUrl) return
    setError(null)
    try {
      await axios.delete(`${apiUrl}/api/history/${scan.id}`, { headers: authHeaders() })
      setScans(current => current.filter(item => item.id !== scan.id))
      setDetails(current => (current?.id === scan.id ? null : current))
    } catch (err) {
      setError(err.response?.data?.error || 'Could not delete the scan.')
    }
  }

  return (
    <section className="card history-panel" aria-label="Scan History">
      <button
        type="button"
        className="history-toggle"
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
      >
        <span className="history-toggle-left"><History /> Scan History</span>
        <span className="history-toggle-right">{open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}</span>
      </button>

      {open && (
        <div className="history-body">
          {!user && (
            <p className="muted" style={{ paddingTop: 20, fontSize: '0.9rem' }}>
              Sign in to save scans and view your personal scan history. Guest scanning still works without an account.
            </p>
          )}
          {user && (
            <>
              <form onSubmit={handleSearch} className="history-filters">
                <input
                  className="field"
                  aria-label="Search produce name"
                  placeholder="Search produce name"
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                />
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
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => fetchHistory(buildParams(query, status))}
                >
                  <RefreshCw size={16} /> Refresh
                </button>
              </form>

              {error && <p role="alert" className="error-text" style={{ marginBottom: 12 }}>{error}</p>}
              {loading && <p className="muted" style={{ fontSize: '0.9rem' }}>Loading scan history…</p>}

              {!loading && scans.length === 0 && (
                <p className="muted" style={{ fontSize: '0.9rem' }}>No scans yet.</p>
              )}

              {!loading && scans.length > 0 && (
                <ul className="history-list">
                  {scans.map(scan => (
                    <li key={scan.id} className="history-item">
                      <div className="history-item-main">
                        <span className="history-item-name">{scan.item || 'Unknown item'}</span>
                        <span className={`status-pill ${statusClass(scan.status)}`} style={{ fontSize: '0.68rem', padding: '3px 9px' }}>
                          {scan.status || '—'}
                        </span>
                      </div>
                      <span className="history-item-meta">
                        {scan.mode} · {scan.confidence != null ? `${scan.confidence}%` : '—'} · {formatDate(scan.created_at)}
                      </span>
                      <div className="history-item-actions">
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => openDetails(scan)}
                          aria-label={`View scan ${scan.id}`}
                        >
                          View
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm btn-danger-ghost"
                          onClick={() => handleDelete(scan)}
                          aria-label={`Delete scan ${scan.id}`}
                        >
                          <Trash2 size={15} /> Delete
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {detailLoading && <p className="muted" style={{ fontSize: '0.9rem', marginTop: 16 }}>Loading details…</p>}

              {details && !detailLoading && (
                <div className="history-detail">
                  <div className="history-detail-head">
                    <strong style={{ fontSize: '0.92rem' }}>Scan #{details.id} details</strong>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDetails(null)}>
                      Close
                    </button>
                  </div>
                  <pre>{JSON.stringify(details.result, null, 2)}</pre>
                  <div style={{ marginTop: 12 }}>
                    <ReportActions
                      result={{ ...(details.result || {}), id: details.id }}
                      timestamp={details.created_at}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
