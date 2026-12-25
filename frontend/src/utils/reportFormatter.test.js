import { describe, expect, it } from 'vitest'
import { formatReport, REPORT_DISCLAIMER } from './reportFormatter'

describe('formatReport', () => {
  it('formats a complete plain-text inspection summary', () => {
    const result = {
      item: 'apple',
      status: 'FRESH',
      confidence: 91,
      indicators: ['firm skin', 'no bruising'],
      shelf_life: '5-7 days',
      storage_tip: 'refrigerate'
    }

    const report = formatReport(result, { timestamp: '2026-01-01T12:00:00.000Z' })

    expect(report).toContain('FRESHSCAN INSPECTION REPORT')
    expect(report).toContain('Item: apple')
    expect(report).toContain('Status: FRESH')
    expect(report).toContain('Confidence: 91%')
    expect(report).toContain('Indicators: firm skin; no bruising')
    expect(report).toContain('Shelf life: 5-7 days')
    expect(report).toContain('Storage tip: refrigerate')
    expect(report).toContain('Captured: ')
    expect(report).toContain(`Note: ${REPORT_DISCLAIMER}`)
  })

  it('uses placeholders for missing fields', () => {
    const report = formatReport({}, { timestamp: '' })

    expect(report).toContain('Item: —')
    expect(report).toContain('Status: —')
    expect(report).toContain('Confidence: —')
    expect(report).toContain('Indicators: —')
    expect(report).toContain('Shelf life: —')
    expect(report).toContain('Storage tip: —')
    expect(report).toContain('Captured: —')
  })

  it('prefers an explicit result timestamp', () => {
    const report = formatReport(
      { item: 'banana', created_at: '2026-01-01T00:00:00.000Z' },
      { timestamp: 'captured-now' }
    )

    expect(report).toContain('Captured: captured-now')
  })
})
