import axios, { AxiosError, type AxiosRequestConfig, type InternalAxiosRequestConfig } from 'axios'
import type { TokenResponse } from '@/types'

export const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '/api/v1'
const CSRF_KEY = 'ciq-csrf'

/** The access token lives only in memory (never localStorage) to limit XSS exposure. */
let accessToken: string | null = null
let onSessionChange: ((s: TokenResponse | null) => void) | null = null

export const tokenStore = {
  get: () => accessToken,
  set(session: TokenResponse | null) {
    accessToken = session?.access_token ?? null
    try {
      if (session) localStorage.setItem(CSRF_KEY, session.csrf_token)
      else localStorage.removeItem(CSRF_KEY)
    } catch {
      /* storage unavailable */
    }
    onSessionChange?.(session)
  },
  csrf(): string | null {
    try {
      return localStorage.getItem(CSRF_KEY)
    } catch {
      return null
    }
  },
  subscribe(fn: (s: TokenResponse | null) => void) {
    onSessionChange = fn
  },
}

export const api = axios.create({ baseURL: API_BASE, withCredentials: true, timeout: 120_000 })

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.set('Authorization', `Bearer ${accessToken}`)
  return config
})

let refreshPromise: Promise<TokenResponse | null> | null = null

/** Single-flight refresh using the HttpOnly cookie + session-bound CSRF token. */
export function refreshSession(): Promise<TokenResponse | null> {
  if (!refreshPromise) {
    const csrf = tokenStore.csrf()
    refreshPromise = (csrf
      ? axios
          .post<TokenResponse>(`${API_BASE}/auth/refresh`, null, {
            withCredentials: true,
            headers: { 'X-CSRF-Token': csrf },
          })
          .then((r) => {
            tokenStore.set(r.data)
            return r.data
          })
          .catch(() => {
            tokenStore.set(null)
            return null
          })
      : Promise.resolve(null)
    ).finally(() => {
      setTimeout(() => (refreshPromise = null), 0)
    })
  }
  return refreshPromise
}

api.interceptors.response.use(
  (r) => r,
  async (error: AxiosError<ApiErrorBody>) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined
    const code = error.response?.data?.error?.code
    const url = original?.url || ''
    if (
      error.response?.status === 401 &&
      original &&
      !original._retry &&
      !url.includes('/auth/login') &&
      !url.includes('/auth/refresh') &&
      code !== 'invalid_credentials'
    ) {
      original._retry = true
      const session = await refreshSession()
      if (session) {
        original.headers.set('Authorization', `Bearer ${session.access_token}`)
        return api(original)
      }
    }
    return Promise.reject(error)
  },
)

export interface ApiErrorBody {
  error?: { code: string; message: string; details?: unknown }
}

export function getErrorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const ax = err as AxiosError<ApiErrorBody>
  if (ax?.isAxiosError) {
    if (!ax.response) return 'Cannot reach the server. Is the backend running?'
    const e = ax.response.data?.error
    if (e?.code === 'validation_error' && Array.isArray(e.details) && e.details.length) {
      const d = e.details[0] as { field?: string; message?: string }
      return d.message?.replace(/^Value error, /, '') || e.message
    }
    if (e?.message) return e.message
  }
  if (err instanceof Error) return err.message
  return fallback
}

/** Download a protected file (auth header) and save it. */
export async function downloadFile(url: string, fallbackName: string, config?: AxiosRequestConfig) {
  const res = await api.get(url, { responseType: 'blob', ...config })
  const cd = (res.headers['content-disposition'] as string | undefined) || ''
  const m = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(cd)
  const name = m ? decodeURIComponent(m[1] || m[2]) : fallbackName
  const { downloadBlob } = await import('@/utils')
  downloadBlob(res.data as Blob, name)
}
