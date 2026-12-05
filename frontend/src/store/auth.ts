import { create } from 'zustand'
import { api, refreshSession, tokenStore } from '@/services/api'
import type { TokenResponse, User } from '@/types'

type Status = 'loading' | 'authenticated' | 'anonymous'

interface AuthState {
  user: User | null
  status: Status
  init: () => Promise<void>
  login: (email: string, password: string, rememberMe: boolean) => Promise<User>
  register: (data: { full_name: string; email: string; password: string; confirm_password: string }) => Promise<User>
  logout: () => Promise<void>
  setUser: (u: User) => void
  clear: () => void
}

let initPromise: Promise<void> | null = null

export const useAuth = create<AuthState>((set) => {
  tokenStore.subscribe((s: TokenResponse | null) => {
    if (s) set({ user: s.user, status: 'authenticated' })
    else set({ user: null, status: 'anonymous' })
  })

  return {
    user: null,
    status: 'loading',
    init: () => {
      // Restore the session from the HttpOnly refresh cookie on page load.
      initPromise ??= refreshSession().then((s) => {
        if (!s) set({ user: null, status: 'anonymous' })
      })
      return initPromise
    },
    async login(email, password, rememberMe) {
      const { data } = await api.post<TokenResponse>('/auth/login', { email, password, remember_me: rememberMe })
      tokenStore.set(data)
      return data.user
    },
    async register(body) {
      const { data } = await api.post<TokenResponse>('/auth/register', body)
      tokenStore.set(data)
      return data.user
    },
    async logout() {
      try {
        await api.post('/auth/logout', null, { headers: { 'X-CSRF-Token': tokenStore.csrf() ?? '' } })
      } catch {
        /* server session may already be gone */
      }
      tokenStore.set(null)
    },
    setUser: (u) => set({ user: u }),
    clear: () => tokenStore.set(null),
  }
})
