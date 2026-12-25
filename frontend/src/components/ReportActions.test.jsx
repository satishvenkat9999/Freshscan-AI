import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ReportActions from './ReportActions'
import { formatReport } from '../utils/reportFormatter'

const RESULT = {
  item: 'apple',
  status: 'FRESH',
  confidence: 91,
  indicators: ['firm skin'],
  shelf_life: '5-7 days',
  storage_tip: 'refrigerate'
}
const TIMESTAMP = '2026-01-01T12:00:00.000Z'

describe('ReportActions', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(() => Promise.resolve()) }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('copies a clean report and confirms with Copied!', async () => {
    render(<ReportActions result={RESULT} timestamp={TIMESTAMP} />)

    fireEvent.click(screen.getByRole('button', { name: /Copy Summary/ }))

    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      formatReport(RESULT, { timestamp: TIMESTAMP })
    ))
    expect((await screen.findAllByText('Copied!')).length).toBeGreaterThan(0)
  })

  it('opens the browser print dialog from the print button', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    render(<ReportActions result={RESULT} timestamp={TIMESTAMP} />)

    fireEvent.click(screen.getByRole('button', { name: /Print \/ Save PDF/ }))

    expect(print).toHaveBeenCalledTimes(1)
  })
})
