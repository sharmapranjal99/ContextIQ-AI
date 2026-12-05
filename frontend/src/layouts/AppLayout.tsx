import { AnimatePresence, motion } from 'framer-motion'
import { Bell, CheckCheck, LogOut, Menu, Moon, PanelLeftClose, PanelLeftOpen, Settings, Sun, User as UserIcon, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Logo } from '@/components/brand/Logo'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Popover, PopoverContent, PopoverTrigger } from '@/components/ui/overlays'
import { Avatar, Tooltip } from '@/components/ui/primitives'
import { useAvatarUrl } from '@/features/profile/useAvatar'
import { api } from '@/services/api'
import { useAuth } from '@/store/auth'
import { useUI } from '@/store/ui'
import type { Notification } from '@/types'
import { cn, timeAgo } from '@/utils'
import { NAV } from './nav'

function SidebarContent({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const user = useAuth((s) => s.user)
  const logout = useAuth((s) => s.logout)
  const navigate = useNavigate()
  const unread = useUI((s) => s.unread)
  return (
    <nav aria-label="Main navigation" className="flex h-full flex-col">
      <div className={cn('flex h-14 items-center border-b border-border px-4', collapsed && 'justify-center px-2')}>
        <Link to="/dashboard" onClick={onNavigate} aria-label="ContextIQ AI home">
          <Logo collapsed={collapsed} />
        </Link>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {NAV.filter((g) => !g.admin || user?.role === 'admin').map((group) => (
          <div key={group.label}>
            {!collapsed && <div className="mb-1.5 px-2 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground/80">{group.label}</div>}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const link = (
                  <NavLink
                    to={item.to}
                    end={item.to === '/admin'}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                        isActive && 'bg-primary/10 text-foreground dark:bg-primary/15',
                        collapsed && 'justify-center px-0',
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-primary" aria-hidden />}
                        <item.icon className={cn('size-4 shrink-0', isActive && 'text-primary dark:text-indigo-400')} />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                        {item.to === '/notifications' && unread > 0 && (
                          <span className={cn('ml-auto rounded-full bg-primary px-1.5 text-[10px] font-semibold text-white', collapsed && 'absolute right-1 top-1 ml-0 px-1')}>{unread > 99 ? '99+' : unread}</span>
                        )}
                      </>
                    )}
                  </NavLink>
                )
                return <li key={item.to}>{collapsed ? <Tooltip content={item.label} side="right">{link}</Tooltip> : link}</li>
              })}
              {group.label === 'Account' && (
                <li>
                  <button
                    type="button"
                    onClick={async () => {
                      await logout()
                      navigate('/login')
                    }}
                    className={cn('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer', collapsed && 'justify-center px-0')}
                    aria-label="Log out"
                  >
                    <LogOut className="size-4" />
                    {!collapsed && 'Logout'}
                  </button>
                </li>
              )}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  )
}

function NotificationBell() {
  const [items, setItems] = useState<Notification[]>([])
  const [open, setOpen] = useState(false)
  const setUnread = useUI((s) => s.setUnread)
  const unread = useUI((s) => s.unread)
  const navigate = useNavigate()

  const poll = useCallback(async () => {
    try {
      const { data } = await api.get<{ unread: number }>('/notifications/unread-count')
      setUnread(data.unread)
    } catch {
      /* ignore */
    }
  }, [setUnread])

  useEffect(() => {
    void poll()
    const t = setInterval(() => {
      if (!document.hidden) void poll()
    }, 30000)
    return () => clearInterval(t)
  }, [poll])

  useEffect(() => {
    if (!open) return
    api.get('/notifications', { params: { page_size: 8 } }).then((r) => {
      setItems(r.data.items)
      setUnread(r.data.unread)
    }).catch(() => undefined)
  }, [open, setUnread])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} className="relative">
          <Bell />
          {unread > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-primary ring-2 ring-background" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[22rem]">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="text-sm font-semibold">Notifications</span>
          <Button
            variant="ghost"
            size="sm"
            disabled={!unread}
            onClick={async () => {
              await api.post('/notifications/read-all')
              setItems((s) => s.map((n) => ({ ...n, read: true })))
              setUnread(0)
            }}
          >
            <CheckCheck /> Mark all read
          </Button>
        </div>
        <ul className="max-h-96 overflow-y-auto">
          {items.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted-foreground">You're all caught up.</li>}
          {items.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                className={cn('flex w-full gap-3 border-b border-border/60 px-4 py-3 text-left hover:bg-accent cursor-pointer', !n.read && 'bg-primary/5')}
                onClick={async () => {
                  if (!n.read) {
                    await api.post(`/notifications/${n.id}/read`).catch(() => undefined)
                    void poll()
                  }
                  setOpen(false)
                  if (n.link) navigate(n.link)
                }}
              >
                <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-primary')} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{n.title}</span>
                  <span className="line-clamp-2 block text-xs text-muted-foreground">{n.message}</span>
                  <span className="mt-1 block text-[11px] text-muted-foreground">{timeAgo(n.created_at)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="p-2">
          <Button variant="ghost" size="sm" className="w-full" onClick={() => { setOpen(false); navigate('/notifications') }}>
            View all notifications
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function ThemeToggle() {
  const theme = useUI((s) => s.theme)
  const setTheme = useUI((s) => s.setTheme)
  const isDark = theme === 'dark' || (theme === 'system' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  return (
    <Tooltip content={isDark ? 'Switch to light mode' : 'Switch to dark mode'}>
      <Button variant="ghost" size="icon" aria-label="Toggle theme" onClick={() => setTheme(isDark ? 'light' : 'dark')}>
        {isDark ? <Sun /> : <Moon />}
      </Button>
    </Tooltip>
  )
}

export default function AppLayout() {
  const collapsed = useUI((s) => s.sidebarCollapsed)
  const toggle = useUI((s) => s.toggleSidebar)
  const mobileOpen = useUI((s) => s.mobileNavOpen)
  const setMobile = useUI((s) => s.setMobileNav)
  const user = useAuth((s) => s.user)
  const logout = useAuth((s) => s.logout)
  const navigate = useNavigate()
  const location = useLocation()
  const avatar = useAvatarUrl(user?.has_avatar)
  const fullBleed = location.pathname.startsWith('/chat')

  useEffect(() => setMobile(false), [location.pathname, setMobile])

  return (
    <div className="flex h-full">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2">
        Skip to content
      </a>
      <aside className={cn('hidden shrink-0 border-r border-border bg-sidebar transition-[width] duration-200 lg:block', collapsed ? 'w-[68px]' : 'w-60')}>
        <SidebarContent collapsed={collapsed} />
      </aside>

      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div className="fixed inset-0 z-40 bg-black/60 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMobile(false)} />
            <motion.aside
              className="fixed inset-y-0 left-0 z-50 w-64 border-r border-border bg-sidebar lg:hidden"
              initial={{ x: -280 }}
              animate={{ x: 0 }}
              exit={{ x: -280 }}
              transition={{ type: 'tween', duration: 0.2 }}
            >
              <button className="absolute right-3 top-4 rounded p-1 text-muted-foreground" aria-label="Close menu" onClick={() => setMobile(false)}>
                <X className="size-4" />
              </button>
              <SidebarContent collapsed={false} onNavigate={() => setMobile(false)} />
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur sm:px-5">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" onClick={() => setMobile(true)}>
            <Menu />
          </Button>
          <Button variant="ghost" size="icon" className="hidden lg:inline-flex" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={toggle}>
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
          <div className="flex-1" />
          <ThemeToggle />
          <NotificationBell />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="ml-1 flex items-center gap-2 rounded-lg p-1 hover:bg-accent cursor-pointer" aria-label="Account menu">
                <Avatar src={avatar} name={user?.full_name} />
                <span className="hidden max-w-32 truncate text-sm font-medium md:block">{user?.full_name}</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuLabel>
                <div className="font-medium text-foreground">{user?.full_name}</div>
                <div className="truncate">{user?.email}</div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => navigate('/profile')}>
                <UserIcon /> Profile
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigate('/settings')}>
                <Settings /> Settings
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                destructive
                onSelect={async () => {
                  await logout()
                  toast.success('Signed out')
                  navigate('/login')
                }}
              >
                <LogOut /> Log out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <main id="main" className={cn('min-h-0 flex-1', fullBleed ? 'overflow-hidden' : 'overflow-y-auto')}>
          {fullBleed ? (
            <Outlet />
          ) : (
            <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
              <Outlet />
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
