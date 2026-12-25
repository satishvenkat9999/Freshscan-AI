export const REPORT_DISCLAIMER = 'Visual-only assessment; not a substitute for laboratory testing. Consume with caution if unsure.'

function textOrDash(value) {
  const text = value == null ? '' : String(value).trim()
  return text || '—'
}

function formatConfidence(value) {
  if (value == null || value === '') return '—'
  return typeof value === 'number' ? `${value}%` : String(value)
}

function formatIndicators(value) {
  if (Array.isArray(value)) {
    const items = value.map(item => String(item).trim()).filter(Boolean)
    return items.length ? items.join('; ') : '—'
  }
  return textOrDash(value)
}

function formatTimestamp(value) {
  const raw = value === undefined || value === null
    ? new Date().toISOString()
    : String(value)
  if (!raw.trim()) return '—'
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return textOrDash(raw)
  return parsed.toLocaleString()
}

export function formatReport(result = {}, options = {}) {
  const timestamp = options.timestamp !== undefined
    ? options.timestamp
    : (result.captured_at ?? result.created_at ?? result.timestamp)

  return [
    'FRESHSCAN INSPECTION REPORT',
    `Item: ${textOrDash(result.item)}`,
    `Status: ${textOrDash(result.status)}`,
    `Confidence: ${formatConfidence(result.confidence)}`,
    `Indicators: ${formatIndicators(result.indicators)}`,
    `Shelf life: ${textOrDash(result.shelf_life)}`,
    `Storage tip: ${textOrDash(result.storage_tip)}`,
    `Captured: ${formatTimestamp(timestamp)}`,
    `Note: ${REPORT_DISCLAIMER}`
  ].join('\n')
}

export default formatReport
