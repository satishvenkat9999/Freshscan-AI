import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CameraCapture from './CameraCapture'

const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')

function setMediaDevices(value) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value
  })
}

function mockedStream() {
  const track = {
    kind: 'video',
    label: 'mock camera',
    readyState: 'live',
    enabled: true,
    muted: false,
    getSettings: () => ({ width: 1280, height: 720, frameRate: 30, facingMode: 'environment' }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    stop: vi.fn()
  }

  return {
    active: true,
    getTracks: () => [track],
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  }
}

afterEach(() => {
  if (originalMediaDevices) {
    Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices)
  } else {
    delete navigator.mediaDevices
  }
})

describe('CameraCapture', () => {
  it('keeps the diagnostics overlay hidden by default', () => {
    render(<CameraCapture onVideoReady={vi.fn()} onRecordingChange={vi.fn()} />)

    expect(screen.getByRole('button', { name: /Open Camera/ })).toBeInTheDocument()
    expect(screen.queryByText(/Recorder diagnostics/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Hide$/ })).not.toBeInTheDocument()
  })

  it('handles missing navigator.mediaDevices without crashing', async () => {
    setMediaDevices(undefined)
    render(<CameraCapture onVideoReady={vi.fn()} onRecordingChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /Open Camera/ }))

    expect(await screen.findByText(/Camera capture requires HTTPS or localhost/)).toBeInTheDocument()
  })

  it('uses mocked navigator.mediaDevices to reach the ready state', async () => {
    const stream = mockedStream()
    const getUserMedia = vi.fn().mockResolvedValue(stream)
    setMediaDevices({ getUserMedia })
    render(<CameraCapture onVideoReady={vi.fn()} onRecordingChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /Open Camera/ }))

    expect(await screen.findByRole('button', { name: /Start Recording/ })).toBeInTheDocument()
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(getUserMedia.mock.calls[0][0]).toMatchObject({ video: { facingMode: 'environment' }, audio: false })
    await waitFor(() => expect(stream.getTracks()).toHaveLength(1))
  })
})
