import React from 'react'
import { Link } from 'react-router-dom'
import {
  Activity, ArrowRight, Clapperboard, Gauge, History as HistoryIcon,
  Leaf, ScanLine, Snowflake, Sparkles
} from 'lucide-react'
import { useDebug } from '../hooks/useDebug'

const features = [
  {
    icon: Clapperboard,
    eyebrow: 'Guided capture',
    title: 'Multi-angle video capture',
    detail: 'Record a short clip while the app guides coverage, checks frame quality, and builds a complete view of the item.'
  },
  {
    icon: Gauge,
    eyebrow: 'Vision intelligence',
    title: 'Instant freshness & confidence',
    detail: 'Get a clear freshness verdict with a confidence score grounded in visible evidence across multiple frames.'
  },
  {
    icon: Snowflake,
    eyebrow: 'Practical guidance',
    title: 'Shelf-life & storage advice',
    detail: 'Know what to do next with concise shelf-life estimates and storage guidance tailored to the produce.'
  }
]

export default function HomePage() {
  const { enabled, toggle } = useDebug()

  return (
    <div className="home-page">
      <section className="home-hero">
        <div className="home-hero-copy">
          <span className="eyebrow"><Sparkles /> AI produce inspection</span>
          <h1>Know what&apos;s fresh <span>before it isn&apos;t.</span></h1>
          <p className="hero-lede">
            FreshScan turns a guided phone camera scan into a clear freshness report with confidence,
            shelf life, and storage guidance.
          </p>
          <div className="hero-actions">
            <Link to="/scan" className="btn btn-primary btn-lg">
              <ScanLine /> Launch Live Scanner
            </Link>
            <Link to="/history" className="btn btn-secondary btn-lg">
              <HistoryIcon /> View History
            </Link>
          </div>
          <div className="hero-proof">
            <span><Leaf /> Visual-only assessment</span>
            <span><Activity /> Multi-frame confidence</span>
          </div>
        </div>

        <div className="hero-visual" aria-hidden="true">
          <div className="hero-glow" />
          <div className="hero-architectural-grid" />
          <div className="hero-scan-card">
            <div className="hero-scan-top">
              <span className="hero-scan-status"><span /> Live scan</span>
              <span className="hero-scan-frame mono">S3 / 5</span>
            </div>
            <div className="hero-scan-orb"><Leaf /></div>
            <p className="hero-scan-item">Honeycrisp apple</p>
            <div className="hero-scan-score">
              <span>Freshness</span>
              <strong className="mono">96%</strong>
            </div>
            <div className="hero-score-track"><span /></div>
            <div className="hero-scan-chips">
              <span>FRESH</span>
              <span>5–7 days</span>
            </div>
          </div>
          <div className="hero-float-card">
            <span className="hero-float-icon"><ScanLine /></span>
            <div>
              <strong>Coverage complete</strong>
              <span>Top, sides &amp; base captured</span>
            </div>
          </div>
        </div>
      </section>

      <section className="bento-features" aria-label="FreshScan features">
        {features.map(feature => {
          const Icon = feature.icon
          return (
            <article key={feature.title} className="feature-card">
              <span className="feature-icon"><Icon /></span>
              <span className="feature-eyebrow">{feature.eyebrow}</span>
              <h2>{feature.title}</h2>
              <p>{feature.detail}</p>
              <span className="feature-link">Explore in Inspect <ArrowRight /></span>
            </article>
          )
        })}
      </section>

      <footer className="home-footer">
        <div>
          <strong>FreshScan</strong>
          <span>Freshness analysis, clearly reported.</span>
        </div>
        <button
          type="button"
          className={`diagnostics-toggle${enabled ? ' active' : ''}`}
          onClick={toggle}
          aria-pressed={enabled}
        >
          <Activity /> Diagnostics {enabled ? 'On' : 'Off'}
        </button>
      </footer>
    </div>
  )
}
