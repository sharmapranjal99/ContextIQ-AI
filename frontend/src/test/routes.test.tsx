import { screen, waitFor } from '@testing-library/react'
import { renderWithProviders as render } from './render'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { NAV } from '@/layouts/nav'

describe('navigation', () => {
  it('every sidebar link points to a defined route', async () => {
    const { router } = await import('@/routes')
    const paths = new Set<string>()
    const walk = (routes: typeof router.routes) => routes.forEach((r) => { if (r.path) paths.add(r.path); if (r.children) walk(r.children) })
    walk(router.routes)
    for (const group of NAV) for (const item of group.items) expect(paths.has(item.to), item.to).toBe(true)
  })
})

describe('route guards', () => {
  it('redirects anonymous users to the login page', async () => {
    const { useAuth } = await import('@/store/auth')
    useAuth.setState({ status: 'anonymous', user: null })
    const { router: appRouter } = await import('@/routes')
    const memory = createMemoryRouter(appRouter.routes, { initialEntries: ['/dashboard'] })
    render(<RouterProvider router={memory} />)
    await waitFor(() => expect(memory.state.location.pathname).toBe('/login'))
    expect(memory.state.location.search).toContain('next=%2Fdashboard')
    expect(await screen.findByRole('heading', { name: /sign in to contextiq ai/i })).toBeInTheDocument()
  })
  it('blocks non-admins from the admin area', async () => {
    const { useAuth } = await import('@/store/auth')
    useAuth.setState({ status: 'authenticated', user: { id: '1', full_name: 'U', email: 'u@x.io', role: 'user', is_active: true, has_avatar: false, created_at: '' } })
    const { router: appRouter } = await import('@/routes')
    const memory = createMemoryRouter(appRouter.routes, { initialEntries: ['/admin'] })
    render(<RouterProvider router={memory} />)
    await waitFor(() => expect(memory.state.location.pathname).toBe('/unauthorized'))
  })
})
