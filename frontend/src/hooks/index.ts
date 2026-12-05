import { useCallback, useEffect, useRef, useState } from 'react'
import { api, getErrorMessage } from '@/services/api'

/** Minimal data-fetching hook with loading / error / refetch and stale-response protection. */
export function useApi<T>(url: string | null, params?: Record<string, unknown>, opts: { pollMs?: number } = {}) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState<boolean>(!!url)
  const key = url ? `${url}?${JSON.stringify(params ?? {})}` : null
  const seq = useRef(0)

  const load = useCallback(
    async (silent = false) => {
      if (!url) return
      const id = ++seq.current
      if (!silent) setLoading(true)
      try {
        const res = await api.get<T>(url, { params })
        if (id === seq.current) {
          setData(res.data)
          setError(null)
        }
      } catch (e) {
        if (id === seq.current) setError(getErrorMessage(e))
      } finally {
        if (id === seq.current) setLoading(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  )

  useEffect(() => {
    if (!key) {
      setLoading(false)
      return
    }
    void load()
  }, [key, load])

  useEffect(() => {
    if (!opts.pollMs || !key) return
    // Background refresh only while the tab is visible (saves requests and server work).
    const t = setInterval(() => {
      if (!document.hidden) void load(true)
    }, opts.pollMs)
    return () => clearInterval(t)
  }, [opts.pollMs, key, load])

  return { data, error, loading, refetch: load, setData }
}

export function useDebounce<T>(value: T, delay = 300): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay)
    return () => clearTimeout(t)
  }, [value, delay])
  return v
}

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} · ContextIQ AI` : 'ContextIQ AI'
  }, [title])
}

export function useMediaQuery(q: string) {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches)
  useEffect(() => {
    const mq = window.matchMedia(q)
    const fn = () => setM(mq.matches)
    mq.addEventListener('change', fn)
    return () => mq.removeEventListener('change', fn)
  }, [q])
  return m
}
