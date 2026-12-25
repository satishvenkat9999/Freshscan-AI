import React, { useEffect, useRef, useState } from 'react'
import { Copy, Printer } from 'lucide-react'
import { formatReport } from '../utils/reportFormatter'

export default function ReportActions({ result, timestamp }) {
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(null)
  const timerRef = useRef(null)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(formatReport(result, { timestamp }))
      setCopyError(null)
      setCopied(true)
      clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
      setCopyError('Copy failed.')
    }
  }

  return (
    <div className="report-actions no-print">
      <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopy}>
        <Copy size={16} /> {copied ? 'Copied!' : 'Copy Summary'}
      </button>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()}>
        <Printer size={16} /> Print / Save PDF
      </button>
      <span aria-live="polite" className="sr-only">{copied ? 'Copied!' : copyError || ''}</span>
      {copyError && <span className="error-text" style={{ fontSize: '0.8rem' }}>{copyError}</span>}
    </div>
  )
}
