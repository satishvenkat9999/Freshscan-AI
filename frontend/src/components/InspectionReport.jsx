import React from 'react'
import { AlertCircle, AlertTriangle, Info, RotateCcw } from 'lucide-react'
import ReportActions from './ReportActions'

function statusTone(status) {
  switch (status?.toUpperCase()) {
    case 'FRESH': return 'fresh'
    case 'ROTTEN': return 'rotten'
    case 'BORDERLINE': return 'borderline'
    default: return 'neutral'
  }
}

function StatusPill({ status }) {
  return (
    <span className={`status-pill ${statusTone(status)}`}>
      <span className="status-dot" aria-hidden="true" />
      {status || 'Unknown'}
    </span>
  )
}

function ConfidenceMeter({ value, status }) {
  const pct = typeof value === 'number' ? Math.max(0, Math.min(100, value)) : 0
  return (
    <div className="confidence-meter">
      <div className="confidence-value mono">{value ?? '-'}%</div>
      <div className="confidence-label">Confidence</div>
      <div className="confidence-bar" aria-hidden="true">
        <div className={`confidence-bar-fill ${statusTone(status)}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function IndicatorList({ items }) {
  if (!Array.isArray(items) || items.length === 0) return <span className="muted">No indicators available.</span>
  return (
    <ul className="indicator-list">
      {items.map((indicator, idx) => (
        <li key={idx} className="indicator-chip">{indicator}</li>
      ))}
    </ul>
  )
}

export default function InspectionReport({ result, timestamp, title = 'Inspection Report', onNewScan }) {
  if (!result) return null

  const reasoning = result.reasoning && typeof result.reasoning === 'object' ? result.reasoning : {}
  const rescanReasons = Array.isArray(reasoning.rescan_reasons) ? reasoning.rescan_reasons : []
  const unseenAreas = Array.isArray(reasoning.unseen_areas) ? reasoning.unseen_areas : []
  const conflicts = Array.isArray(reasoning.conflicts) ? reasoning.conflicts : []
  const observations = Array.isArray(result.frame_observations) ? result.frame_observations : []
  const adjustments = Array.isArray(reasoning.adjustments) ? reasoning.adjustments : []
  const hasExplanation = observations.length > 0 || adjustments.length > 0
  const hasPipeline = result.frames_extracted != null || result.frames_selected != null || result.frames_analyzed != null

  return (
    <article className="card bento-report" aria-label={title}>
      <header className="bento-report-head">
        <div className="bento-report-title">
          <span className="section-label"><Info /> {title}</span>
          <h2 className="report-item">{result.item || 'Unknown item'}</h2>
          <div className="report-status-row">
            <StatusPill status={result.status} />
            {result.model_confidence != null && (
              <span className="muted report-model-note">
                Model <span className="mono">{result.model_confidence}%</span>
              </span>
            )}
          </div>
        </div>
        <ConfidenceMeter value={result.confidence} status={result.status} />
      </header>

      {reasoning.rescan_required && (
        <div className="feedback feedback-warn" role="status">
          <AlertTriangle />
          <div>
            <strong className="feedback-title">Rescan recommended</strong>
            <ul className="feedback-list">
              {rescanReasons.map((reason, idx) => <li key={idx}>{reason}</li>)}
            </ul>
          </div>
        </div>
      )}

      <div className="report-bento-side">
        <div className="metric-tile metric-tile-emphasis">
          <p className="metric-label">Shelf Life</p>
          <p className="metric-value">{result.shelf_life || '-'}</p>
        </div>
        <div className="metric-tile metric-tile-emphasis">
          <p className="metric-label">Storage Tip</p>
          <p className="metric-value">{result.storage_tip || '-'}</p>
        </div>
      </div>

      {(reasoning.agreement_rate != null || reasoning.usable_frames != null || result.coverage_assessment || result.same_item_across_frames != null) && (
        <div className="report-signal-grid">
          {reasoning.agreement_rate != null && (
            <div className="metric-tile">
              <p className="metric-label">Agreement</p>
              <p className="metric-value mono">{reasoning.agreement_rate}%</p>
            </div>
          )}
          {reasoning.usable_frames != null && (
            <div className="metric-tile">
              <p className="metric-label">Usable Frames</p>
              <p className="metric-value mono">{reasoning.usable_frames}/{result.frames_selected ?? '-'}</p>
            </div>
          )}
          {result.same_item_across_frames != null && (
            <div className="metric-tile">
              <p className="metric-label">Same Item</p>
              <p className="metric-value">{result.same_item_across_frames ? 'Yes' : 'No'}</p>
            </div>
          )}
          {result.coverage_assessment && (
            <div className="metric-tile">
              <p className="metric-label">Coverage</p>
              <p className="metric-value">{result.coverage_assessment}</p>
            </div>
          )}
        </div>
      )}

      {result.same_item_across_frames === false && (
        <div className="feedback feedback-warn">
          <AlertTriangle />
          <span>Frames did not all show the same item. Keep only one item in view while rotating.</span>
        </div>
      )}

      {unseenAreas.length > 0 && (
        <div className="detail-block">
          <p className="detail-label">Not Seen In Video</p>
          <ul className="indicator-list">
            {unseenAreas.map((area, idx) => <li key={idx} className="indicator-chip">{area}</li>)}
          </ul>
        </div>
      )}

      {conflicts.length > 0 && (
        <div className="detail-block">
          <p className="detail-label">Evidence Conflicts ({conflicts.length})</p>
          <ul className="reason-list">
            {conflicts.map((conflict, idx) => (
              <li key={idx} className="reason-item warn"><AlertCircle /><span>{conflict.text}</span></li>
            ))}
          </ul>
        </div>
      )}

      <div className="detail-block">
        <p className="detail-label">Key Indicators</p>
        <IndicatorList items={result.indicators} />
      </div>

      {hasExplanation && (
        <details className="metric-tile report-explainer">
          <summary>How this verdict was reached</summary>
          <ul>
            {observations.map((observation, idx) => (
              <li key={idx}>
                <strong>Frame {observation.frame_number}:</strong> {observation.condition} — {observation.notes}
              </li>
            ))}
            {adjustments.map((adjustment, idx) => (
              <li key={`a${idx}`}>
                {adjustment.delta !== 0 && `${adjustment.delta > 0 ? '+' : ''}${adjustment.delta}% `}
                {adjustment.reason}
              </li>
            ))}
          </ul>
        </details>
      )}

      {hasPipeline && (
        <p className="muted pipeline-note mono">
          Pipeline: {result.frames_extracted ?? '-'} extracted · {result.frames_selected ?? '-'} selected · {result.frames_analyzed ?? '-'} analyzed
        </p>
      )}

      <footer className="report-footer">
        <p className="disclaimer">Visual assessment only. Not a substitute for laboratory testing.</p>
        <div className="report-footer-actions">
          {onNewScan && (
            <button type="button" className="btn btn-primary btn-sm" onClick={onNewScan}>
              <RotateCcw size={16} /> New Scan
            </button>
          )}
          <ReportActions result={result} timestamp={timestamp} />
        </div>
      </footer>
    </article>
  )
}
