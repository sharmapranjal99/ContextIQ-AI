import { create } from 'zustand'

export type Theme = 'dark' | 'light' | 'system'

function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v == null ? fallback : (JSON.parse(v) as T)
  } catch {
    return fallback
  }
}
function write(key: string, v: unknown) {
  try {
    localStorage.setItem(key, typeof v === 'string' ? v : JSON.stringify(v))
  } catch {
    /* ignore */
  }
}

export function applyTheme(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
}

function readTheme(): Theme {
  try {
    const t = localStorage.getItem('ciq-theme')
    return t === 'light' || t === 'system' || t === 'dark' ? t : 'dark'
  } catch {
    return 'dark'
  }
}

interface UIState {
  theme: Theme
  sidebarCollapsed: boolean
  mobileNavOpen: boolean
  unread: number
  setTheme: (t: Theme) => void
  toggleSidebar: () => void
  setMobileNav: (o: boolean) => void
  setUnread: (n: number) => void
}

export const useUI = create<UIState>((set) => ({
  theme: readTheme(),
  sidebarCollapsed: read('ciq-sidebar-collapsed', false),
  mobileNavOpen: false,
  unread: 0,
  setTheme: (theme) => {
    try {
      localStorage.setItem('ciq-theme', theme)
    } catch {
      /* ignore */
    }
    applyTheme(theme)
    set({ theme })
  },
  toggleSidebar: () =>
    set((s) => {
      write('ciq-sidebar-collapsed', !s.sidebarCollapsed)
      return { sidebarCollapsed: !s.sidebarCollapsed }
    }),
  setMobileNav: (mobileNavOpen) => set({ mobileNavOpen }),
  setUnread: (unread) => set({ unread }),
}))
