import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { api } from '@/services/api'

/** Bumped after avatar upload/removal so every consumer refetches. */
export const useAvatarVersion = create<{ v: number; bump: () => void }>((set) => ({ v: 0, bump: () => set((s) => ({ v: s.v + 1 })) }))

/** The avatar endpoint requires the auth header, so we fetch it as a blob URL. */
export function useAvatarUrl(hasAvatar?: boolean) {
  const v = useAvatarVersion((s) => s.v)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!hasAvatar) {
      setUrl(null)
      return
    }
    let objectUrl: string | null = null
    let cancelled = false
    api
      .get('/profile/avatar', { responseType: 'blob' })
      .then((r) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(r.data as Blob)
        setUrl(objectUrl)
      })
      .catch(() => setUrl(null))
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [hasAvatar, v])
  return url
}
