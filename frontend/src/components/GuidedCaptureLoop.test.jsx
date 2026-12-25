import React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import GuidedCaptureLoop from './GuidedCaptureLoop'

const noop = vi.fn()

function renderLoop(props = {}) {
  const defaults = {
    segments: [],
    guide: null,
    cap: 5,
    uploading: false,
    uploadProgress: 0,
    onFinish: noop,
    onRestart: noop,
    finished: false
  }

  return render(<GuidedCaptureLoop {...defaults} {...props} />)
}

describe('GuidedCaptureLoop', () => {
  it('renders the initial guided-capture state', () => {
    renderLoop()

    expect(screen.getByText('Guided Capture')).toBeInTheDocument()
    expect(screen.getByText(/Record a slow clip of the item/)).toBeInTheDocument()
    expect(screen.getByText('S1 / 5')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Finish inspection/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Restart/ })).toBeInTheDocument()
  })

  it('renders instruction and coverage from a mocked /api/guided-capture/next response', () => {
    const mockedGuide = {
      instruction: {
        action: 'INSTRUCT_AREA',
        area: 'bottom',
        text: 'Now show the BOTTOM of the item — rotate it smoothly and capture another view.'
      },
      coverage: {
        assessment: 'ADEQUATE',
        score: 61,
        seen: ['top', 'sides'],
        remaining_raw: ['bottom of the apple']
      },
      can_stop: false,
      stop_reason: null
    }

    renderLoop({
      segments: [{ status: 'FRESH' }],
      guide: mockedGuide
    })

    expect(screen.getByText(mockedGuide.instruction.text)).toBeInTheDocument()
    expect(screen.getByText('bottom of the apple')).toBeInTheDocument()
    expect(screen.getByText(/covered: top, sides/)).toBeInTheDocument()
    expect(screen.getByText(/coverage ADEQUATE \(61\)/)).toBeInTheDocument()
    expect(screen.getByText(/S1 • FRESH/)).toBeInTheDocument()
    expect(screen.getByText('S2 / 5')).toBeInTheDocument()
  })
})
