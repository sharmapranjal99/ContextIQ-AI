import { fireEvent, screen } from '@testing-library/react'
import { renderWithProviders as render } from './render'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import Login from '@/pages/auth/Login'
import Signup from '@/pages/auth/Signup'

describe('auth forms', () => {
  it('login shows accessible validation errors', async () => {
    render(<MemoryRouter><Login /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument()
    expect(screen.getByText('Password is required')).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true')
  })
  it('signup checks password confirmation', async () => {
    render(<MemoryRouter><Signup /></MemoryRouter>)
    fireEvent.input(screen.getByLabelText('Full name'), { target: { value: 'Ada Lovelace' } })
    fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } })
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'Passw0rd1' } })
    fireEvent.input(screen.getByLabelText('Confirm password'), { target: { value: 'Different1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument()
  })
})
