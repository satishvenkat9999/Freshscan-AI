import React from 'react'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import axios from 'axios'
import App from './App'

vi.mock('axios', () => ({
  default: {
    post: vi.fn(),
    get: vi.fn(),
    delete: vi.fn()
  }
}))

const API_URL = 'http://localhost:3001'
const USER = { id: 1, email: 'user@example.com' }
const HEADERS = { headers: { Authorization: 'Bearer signed-token' } }

const storedScans = [
  {
    id: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    mode: 'video',
    item: 'apple',
    status: 'FRESH',
    confidence: 91
  },
  {
    id: 2,
    created_at: '2026-01-02T00:00:00.000Z',
    mode: 'video',
    item: 'banana',
    status: 'ROTTEN',
    confidence: 64
  }
]

let originalConsoleError

function renderApp(initialEntries = ['/']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <App />
    </MemoryRouter>
  )
}

function mockVideoScanResponse(overrides = {}) {
  return {
    data: {
      item: 'apple',
      status: 'FRESH',
      confidence: 91,
      model_confidence: 93,
      indicators: ['firm skin'],
      shelf_life: '5-7 days',
      storage_tip: 'refrigerate',
      frames_extracted: 12,
      frames_selected: 5,
      frames_analyzed: 5,
      same_item_across_frames: true,
      coverage_assessment: 'GOOD',
      frame_observations: [],
      reasoning: {
        agreement_rate: 100,
        usable_frames: 5,
        unseen_areas: [],
        conflicts: [],
        adjustments: [],
        rescan_required: false,
        rescan_reasons: []
      },
      ...overrides
    }
  }
}

function mockGuideResponse() {
  return {
    data: {
      instruction: { action: 'FINISH', text: 'Done' },
      can_stop: true,
      coverage: { seen: [], remaining_raw: [] }
    }
  }
}

function queueVideoFlow(overrides) {
  axios.post.mockResolvedValueOnce(mockVideoScanResponse(overrides))
  axios.post.mockResolvedValueOnce(mockGuideResponse())
}

async function uploadOnScanPage(overrides) {
  if (overrides || !axios.post.mock.calls.length) queueVideoFlow(overrides)
  const view = renderApp(['/scan'])
  const file = new File(['video-bytes'], 'clip.webm', { type: 'video/webm' })
  fireEvent.change(screen.getByLabelText('Upload inspection video'), { target: { files: [file] } })
  fireEvent.click(screen.getByRole('button', { name: /Analyze Inspection Video/ }))
  return view
}

beforeEach(() => {
  originalConsoleError = console.error
  console.error = () => {}
  localStorage.clear()
  vi.stubEnv('VITE_API_URL', API_URL)
  axios.post.mockReset()
  axios.get.mockReset()
  axios.get.mockImplementation(url => {
    const target = String(url)
    if (target.endsWith('/api/auth/me')) {
      return Promise.resolve({ data: { user: USER } })
    }
    if (/\/api\/history\/\d+$/.test(target)) {
      return Promise.resolve({
        data: {
          id: 1,
          created_at: '2026-01-01T00:00:00.000Z',
          result: { item: 'apple', status: 'FRESH', confidence: 91, indicators: ['firm skin'], shelf_life: '5-7 days', storage_tip: 'refrigerate' }
        }
      })
    }
    if (target.endsWith('/api/history')) {
      return Promise.resolve({ data: { scans: [] } })
    }
    return Promise.resolve({ data: {} })
  })
  axios.delete.mockReset()
  axios.delete.mockResolvedValue({ data: { ok: true } })
})

afterEach(() => {
  console.error = originalConsoleError
  localStorage.clear()
  vi.unstubAllEnvs()
})

describe('FreshScan routes and flows', () => {
  it('renders the home landing page with CTAs and bento features', () => {
    renderApp(['/'])

    expect(screen.getByRole('heading', { name: /Know what/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Launch Live Scanner/ })).toHaveAttribute('href', '/scan')
    expect(screen.getByRole('link', { name: /View History/ })).toHaveAttribute('href', '/history')
    expect(screen.getByText('Multi-angle video capture')).toBeInTheDocument()
    expect(screen.getByText('Instant freshness & confidence')).toBeInTheDocument()
    expect(screen.getByText('Shelf-life & storage advice')).toBeInTheDocument()
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
  })

  it('keeps auth out of the header and links Sign In to the auth page', async () => {
    renderApp(['/'])

    expect(screen.queryByLabelText('Account email')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: /Sign In/ }))

    expect(await screen.findByRole('heading', { name: /Welcome back/ })).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: /Authentication mode/ })).toBeInTheDocument()
  })

  it('toggles the footer diagnostics control without showing recorder diagnostics by default', () => {
    renderApp(['/'])

    expect(screen.queryByText(/Recorder diagnostics/)).not.toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: /Diagnostics Off/ })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(toggle)

    expect(screen.getByRole('button', { name: /Diagnostics On/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText(/Recorder diagnostics/)).not.toBeInTheDocument()
  })

  it('navigates between the primary pages from the navbar', async () => {
    renderApp(['/'])
    const primaryNav = screen.getByRole('navigation', { name: /Primary navigation/ })

    fireEvent.click(within(primaryNav).getByRole('link', { name: 'Inspect' }))
    expect(await screen.findByRole('heading', { name: /Scan with confidence/ })).toBeInTheDocument()
    expect(screen.getByText('Guided Capture')).toBeInTheDocument()

    fireEvent.click(within(primaryNav).getByRole('link', { name: 'History' }))
    expect(await screen.findByRole('heading', { name: /inspection archive/i })).toBeInTheDocument()
  })

  it('renders the scan workspace with guided capture and a hidden diagnostics bar', () => {
    renderApp(['/scan'])

    expect(screen.getByRole('heading', { name: /Scan with confidence/ })).toBeInTheDocument()
    expect(screen.getByText('Guided Capture')).toBeInTheDocument()
    expect(screen.getByText('S1 / 5')).toBeInTheDocument()
    expect(screen.getByLabelText('Upload inspection video')).toBeInTheDocument()
    expect(screen.queryByText(/Recorder diagnostics/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /New Scan/ })).not.toBeInTheDocument()
  })

  it('uploads a mocked inspection video and shows the bento report', async () => {
    await uploadOnScanPage({ item: 'apple' })

    expect(await screen.findByText('apple')).toBeInTheDocument()
    expect(screen.getByText('FRESH')).toBeInTheDocument()
    expect(screen.getByText('5-7 days')).toBeInTheDocument()
    expect(screen.getByText('refrigerate')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /New Scan/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Copy Summary/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Print \/ Save PDF/ })).toBeInTheDocument()
    expect(axios.post.mock.calls[0][0]).toBe(`${API_URL}/api/video-scan`)
    expect(axios.post.mock.calls[0][2].headers.Authorization).toBeUndefined()

    fireEvent.click(screen.getByRole('button', { name: /New Scan/ }))

    expect(await screen.findByText('Guided Capture')).toBeInTheDocument()
    expect(screen.queryByText('apple')).not.toBeInTheDocument()
  })

  it('renders a mocked video-scan error and re-enables analysis', async () => {
    axios.post.mockRejectedValueOnce({ response: { data: { error: 'Server busy' } } })
    renderApp(['/scan'])
    const file = new File(['video-bytes'], 'clip.webm', { type: 'video/webm' })
    fireEvent.change(screen.getByLabelText('Upload inspection video'), { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: /Analyze Inspection Video/ }))

    expect(await screen.findByText('Server busy')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: /Analyze Inspection Video/ })).not.toBeDisabled())
  })

  it('restores a stored session and sends a Bearer token on video scans', async () => {
    localStorage.setItem('freshscan.token', 'signed-token')
    queueVideoFlow({ item: 'banana', confidence: 88, model_confidence: 90, indicators: ['firm'], shelf_life: '4-6 days' })

    renderApp(['/scan'])
    expect(await screen.findByText(USER.email)).toBeInTheDocument()
    expect(axios.get).toHaveBeenCalledWith(`${API_URL}/api/auth/me`, HEADERS)

    const file = new File(['video-bytes'], 'clip.webm', { type: 'video/webm' })
    fireEvent.change(screen.getByLabelText('Upload inspection video'), { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: /Analyze Inspection Video/ }))

    expect(await screen.findByText('banana')).toBeInTheDocument()
    expect(axios.post.mock.calls[0][2].headers.Authorization).toBe('Bearer signed-token')
  })

  it('clears an invalid stored token and returns the header to signed out', async () => {
    localStorage.setItem('freshscan.token', 'bad-token')
    axios.get.mockImplementationOnce(() => Promise.reject(new Error('unauthorized')))

    renderApp(['/'])

    await waitFor(() => expect(localStorage.getItem('freshscan.token')).toBeNull())
    expect(await screen.findByRole('link', { name: /Sign In/ })).toBeInTheDocument()
  })

  it('shows a signed-out history empty state with a single auth CTA', async () => {
    renderApp(['/history'])

    expect(await screen.findByText('History is private by design')).toBeInTheDocument()
    const cta = screen.getAllByRole('link', { name: /Sign In/ }).find(link => link.getAttribute('href') === '/auth')
    expect(cta).toBeDefined()
    expect(axios.get).not.toHaveBeenCalled()
  })

  it('loads signed-in history metrics, opens a saved report, and deletes a scan', async () => {
    localStorage.setItem('freshscan.token', 'signed-token')
    axios.get.mockImplementation(url => {
      const target = String(url)
      if (target.endsWith('/api/auth/me')) return Promise.resolve({ data: { user: USER } })
      if (/\/api\/history\/1$/.test(target)) {
        return Promise.resolve({
          data: {
            id: 1,
            created_at: '2026-01-01T00:00:00.000Z',
            result: { item: 'apple', status: 'FRESH', confidence: 91, indicators: ['firm skin'], shelf_life: '5-7 days', storage_tip: 'refrigerate' }
          }
        })
      }
      if (target.endsWith('/api/history')) return Promise.resolve({ data: { scans: storedScans } })
      return Promise.resolve({ data: {} })
    })

    renderApp(['/history'])

    expect(await screen.findByText('apple')).toBeInTheDocument()
    expect(screen.getByText('banana')).toBeInTheDocument()
    expect(screen.getByText('Total Scans')).toBeInTheDocument()
    expect(screen.getByText('Fresh Count')).toBeInTheDocument()
    expect(screen.getByText('Latest Scan')).toBeInTheDocument()
    expect(axios.get).toHaveBeenCalledWith(`${API_URL}/api/history`, { params: { limit: 50 }, headers: { Authorization: 'Bearer signed-token' } })

    fireEvent.click(screen.getByRole('button', { name: /View report for apple/ }))

    expect(await screen.findByText('Scan #1 details')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /Copy Summary/ })).toBeInTheDocument()
    expect(axios.get).toHaveBeenCalledWith(`${API_URL}/api/history/1`, HEADERS)

    fireEvent.click(screen.getByRole('button', { name: 'Delete scan 2' }))

    await waitFor(() => expect(axios.delete).toHaveBeenCalledWith(`${API_URL}/api/history/2`, HEADERS))
    await waitFor(() => expect(screen.queryByText('banana')).not.toBeInTheDocument())
    expect(screen.getAllByText('apple').length).toBeGreaterThan(0)
  })

  it('registers an account and redirects into the scanner', async () => {
    axios.post.mockResolvedValueOnce({ data: { token: 'new-token', user: USER } })
    const { container } = renderApp(['/auth'])

    const modeGroup = screen.getByRole('group', { name: /Authentication mode/ })
    fireEvent.click(within(modeGroup).getByRole('button', { name: /Create Account/ }))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    fireEvent.click(container.querySelector('button[type="submit"]'))

    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
      `${API_URL}/api/auth/register`,
      { email: 'new@example.com', password: 'password123' }
    ))
    expect(await screen.findByText('Guided Capture')).toBeInTheDocument()
    expect(localStorage.getItem('freshscan.token')).toBe('new-token')
  })

  it('logs in and redirects back to history when requested', async () => {
    axios.post.mockResolvedValueOnce({ data: { token: 'login-token', user: USER } })
    const { container } = renderApp(['/auth?next=/history'])

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'user@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    fireEvent.click(container.querySelector('button[type="submit"]'))

    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
      `${API_URL}/api/auth/login`,
      { email: 'user@example.com', password: 'password123' }
    ))
    expect(await screen.findByRole('heading', { name: /inspection archive/i })).toBeInTheDocument()
    expect(localStorage.getItem('freshscan.token')).toBe('login-token')
  })

  it('shows a clear validation error for a short registration password', async () => {
    const { container } = renderApp(['/auth'])
    const modeGroup = screen.getByRole('group', { name: /Authentication mode/ })
    fireEvent.click(within(modeGroup).getByRole('button', { name: /Create Account/ }))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'short' } })
    fireEvent.click(container.querySelector('button[type="submit"]'))

    expect(await screen.findByText('Password must be at least 8 characters.')).toBeInTheDocument()
    expect(axios.post).not.toHaveBeenCalled()
  })
})
