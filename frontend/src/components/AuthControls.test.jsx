import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import axios from 'axios'
import AuthControls from './AuthControls'

vi.mock('axios', () => ({
  default: {
    post: vi.fn()
  }
}))

const API_URL = 'http://localhost:3001'
const USER = { id: 1, email: 'user@example.com' }

beforeEach(() => {
  localStorage.clear()
  axios.post.mockReset()
})

afterEach(() => {
  localStorage.clear()
})

describe('AuthControls', () => {
  it('registers a new account and stores the returned token', async () => {
    axios.post.mockResolvedValueOnce({ data: { token: 'new-token', user: USER } })
    const onAuthChange = vi.fn()

    render(<AuthControls apiUrl={API_URL} user={null} onAuthChange={onAuthChange} />)
    fireEvent.click(screen.getByRole('button', { name: /^Sign In$/ }))
    fireEvent.click(screen.getByRole('button', { name: /Need an account\? Register/ }))
    fireEvent.change(screen.getByLabelText('Account email'), { target: { value: 'new@example.com' } })
    fireEvent.change(screen.getByLabelText('Account password'), { target: { value: 'password123' } })
    fireEvent.click(screen.getByRole('button', { name: /Register/ }))

    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
      `${API_URL}/api/auth/register`,
      { email: 'new@example.com', password: 'password123' }
    ))
    expect(localStorage.getItem('freshscan.token')).toBe('new-token')
    expect(onAuthChange).toHaveBeenCalledWith(USER)
  })

  it('signs out and clears the stored token', () => {
    localStorage.setItem('freshscan.token', 'old-token')
    const onAuthChange = vi.fn()

    render(<AuthControls apiUrl={API_URL} user={USER} onAuthChange={onAuthChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }))

    expect(localStorage.getItem('freshscan.token')).toBeNull()
    expect(onAuthChange).toHaveBeenCalledWith(null)
  })

  it('shows a login error without changing auth state', async () => {
    axios.post.mockRejectedValueOnce({ response: { data: { error: 'Invalid email or password.' } } })
    const onAuthChange = vi.fn()
    const { container } = render(<AuthControls apiUrl={API_URL} user={null} onAuthChange={onAuthChange} />)

    fireEvent.click(screen.getByRole('button', { name: /^Sign In$/ }))
    fireEvent.change(screen.getByLabelText('Account email'), { target: { value: 'user@example.com' } })
    fireEvent.change(screen.getByLabelText('Account password'), { target: { value: 'wrong-password' } })
    fireEvent.click(container.querySelector('button[type="submit"]'))

    expect(await screen.findByText('Invalid email or password.')).toBeInTheDocument()
    expect(onAuthChange).not.toHaveBeenCalled()
    expect(localStorage.getItem('freshscan.token')).toBeNull()
  })
})
