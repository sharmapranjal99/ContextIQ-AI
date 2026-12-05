import { useEffect } from 'react'
import { RouterProvider } from 'react-router-dom'
import { Toaster } from 'sonner'
import { ConfirmDialogHost } from '@/components/ui/overlays'
import { TooltipProvider } from '@/components/ui/primitives'
import { router } from '@/routes'
import { useAuth } from '@/store/auth'
import { applyTheme, useUI } from '@/store/ui'

export default function App() {
  const init = useAuth((s) => s.init)
  const theme = useUI((s) => s.theme)
  useEffect(() => {
    void init()
  }, [init])
  useEffect(() => {
    applyTheme(theme)
    if (theme !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const fn = () => applyTheme('system')
    mq.addEventListener('change', fn)
    return () => mq.removeEventListener('change', fn)
  }, [theme])
  const isDark = document.documentElement.classList.contains('dark')
  return (
    <TooltipProvider>
      <RouterProvider router={router} />
      <ConfirmDialogHost />
      <Toaster position="bottom-right" theme={isDark ? 'dark' : 'light'} richColors closeButton />
    </TooltipProvider>
  )
}
