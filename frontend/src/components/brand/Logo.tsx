import { cn } from '@/utils'

/** ContextIQ AI mark: a "C" arc (context) wrapping a retrieval core with an orbiting
 *  source node — documents feeding a grounded answer. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-8', className)} role="img" aria-label="ContextIQ AI logo">
      <defs>
        <linearGradient id="ciq-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6366f1" />
          <stop offset="1" stopColor="#8b5cf6" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#ciq-g)" />
      <path d="M21.5 10.2A8 8 0 1 0 21.5 21.8" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M18.4 16h4.8" stroke="#c7d2fe" strokeWidth="1.4" strokeLinecap="round" opacity=".8" />
      <circle cx="16" cy="16" r="2.6" fill="#fff" />
      <circle cx="23.6" cy="16" r="1.7" fill="#c7d2fe" />
    </svg>
  )
}

export function Logo({ className, collapsed }: { className?: string; collapsed?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark className="size-8 shrink-0" />
      {!collapsed && (
        <span className="text-[15px] font-semibold tracking-tight">
          ContextIQ <span className="text-primary dark:text-indigo-400">AI</span>
        </span>
      )}
    </span>
  )
}
