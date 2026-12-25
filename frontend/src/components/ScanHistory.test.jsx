import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import axios from 'axios'
import ScanHistory from './ScanHistory'

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
    delete: vi.fn()
  }
}))

const API_URL = 'http://localhost:3001'
const USER = { id: 1, email: 'user@example.com' }
const HEADERS = { headers: { Authorization: 'Bearer test-token' } }

const storedScans = [
  {
    id: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    mode: 'image',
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

function openPanel() {
  fireEvent.click(screen.getByRole('button', { name: /Scan History/ }))
}

beforeEach(() => {
  localStorage.setItem('freshscan.token', 'test-token')
})

afterEach(() => {
  localStorage.clear()
})

describe('ScanHistory', () => {
  it('loads and lists the signed-in user\'s recent scans when expanded', async () => {
    axios.get.mockResolvedValueOnce({ data: { scans: storedScans } })

    render(<ScanHistory apiUrl={API_URL} user={USER} />)
    openPanel()

    expect(await screen.findByText('apple')).toBeInTheDocument()
    expect(screen.getByText('banana')).toBeInTheDocument()
    expect(axios.get).toHaveBeenCalledWith(`${API_URL}/api/history`, { params: { limit: 50 }, ...HEADERS })
  })

  it('shows an empty state when no scans are stored', async () => {
    axios.get.mockResolvedValueOnce({ data: { scans: [] } })

    render(<ScanHistory apiUrl={API_URL} user={USER} />)
    openPanel()

    expect(await screen.findByText('No scans yet.')).toBeInTheDocument()
    expect(screen.queryByText('apple')).not.toBeInTheDocument()
  })

  it('searches by produce name with a mocked API call', async () => {
    axios.get.mockResolvedValueOnce({ data: { scans: storedScans } })

    render(<ScanHistory apiUrl={API_URL} user={USER} />)
    openPanel()
    await screen.findByText('apple')

    fireEvent.change(screen.getByLabelText('Search produce name'), { target: { value: 'apple' } })
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() => expect(axios.get).toHaveBeenLastCalledWith(
      `${API_URL}/api/history`,
      { params: { limit: 50, q: 'apple' }, ...HEADERS }
    ))
  })

  it('views saved details with a mocked API call', async () => {
    axios.get
      .mockResolvedValueOnce({ data: { scans: storedScans } })
      .mockResolvedValueOnce({ data: { id: 1, result: { item: 'apple', status: 'FRESH' } } })

    render(<ScanHistory apiUrl={API_URL} user={USER} />)
    openPanel()
    await screen.findByText('apple')

    fireEvent.click(screen.getByRole('button', { name: 'View scan 1' }))

    expect(await screen.findByText(/Scan #1 details/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Copy Summary/ })).toBeInTheDocument()
    expect(axios.get).toHaveBeenLastCalledWith(`${API_URL}/api/history/1`, HEADERS)
  })

  it('deletes a scan and removes it from the list', async () => {
    axios.get.mockResolvedValueOnce({ data: { scans: storedScans } })
    axios.delete.mockResolvedValueOnce({ data: { ok: true, id: 2 } })

    render(<ScanHistory apiUrl={API_URL} user={USER} />)
    openPanel()
    await screen.findByText('banana')

    fireEvent.click(screen.getByRole('button', { name: 'Delete scan 2' }))

    await waitFor(() => expect(axios.delete).toHaveBeenCalledWith(`${API_URL}/api/history/2`, HEADERS))
    await waitFor(() => expect(screen.queryByText('banana')).not.toBeInTheDocument())
    expect(screen.getByText('apple')).toBeInTheDocument()
  })

  it('prompts signed-out users to sign in instead of loading private history', async () => {
    render(<ScanHistory apiUrl={API_URL} user={null} />)
    openPanel()

    expect(await screen.findByText(/Sign in to save scans and view your personal scan history/i)).toBeInTheDocument()
    expect(axios.get).not.toHaveBeenCalled()
  })
})
