import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, CircleDashed, Clock, Loader2, Search, XCircle, type LucideIcon } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Badge, Card, Input, Skeleton, Tooltip } from '@/components/ui/primitives'
import { useApi } from '@/hooks'
import type { DocStatus, KnowledgeBase, Page } from '@/types'
import { cn } from '@/utils'
import { Select } from '@/components/ui/overlays'

export function PageHeader({ title, description, actions, icon: Icon }: { title: string; description?: React.ReactNode; actions?: React.ReactNode; icon?: LucideIcon }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex items-start gap-3">
        {Icon && (
          <div className="mt-0.5 hidden rounded-lg border border-border bg-card p-2 text-primary sm:block">
            <Icon className="size-5" />
          </div>
        )}
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
          {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function EmptyState({ icon: Icon, title, description, action, className }: { icon: LucideIcon; title: string; description?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-6 py-12 text-center', className)}>
      <div className="mb-4 rounded-xl bg-primary/10 p-3 text-primary">
        <Icon className="size-6" />
      </div>
      <h3 className="text-sm font-semibold">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-danger/30 bg-danger/5 px-6 py-8 text-center">
      <AlertTriangle className="size-6 text-danger" />
      <p className="text-sm">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  )
}

export function StatCard({ label, value, icon: Icon, hint, loading }: { label: string; value: React.ReactNode; icon: LucideIcon; hint?: React.ReactNode; loading?: boolean }) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <Icon className="size-4 text-muted-foreground" />
      </div>
      {loading ? <Skeleton className="mt-3 h-7 w-20" /> : <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">{value}</div>}
      {hint && <div className="mt-1 text-[11px] text-muted-foreground">{hint}</div>}
    </Card>
  )
}

export function Pagination({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (p: number) => void }) {
  if (total === 0) return null
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-2 pt-4 text-xs text-muted-foreground">
      <span>
        Page {page} of {pages} · {total.toLocaleString()} total
      </span>
      <div className="flex gap-1">
        <Button variant="outline" size="icon-sm" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft />
        </Button>
        <Button variant="outline" size="icon-sm" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <ChevronRight />
        </Button>
      </div>
    </nav>
  )
}

export function SearchInput({ value, onChange, placeholder = 'Search…', className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="pl-8" />
    </div>
  )
}

const DOC_STATUS: Record<DocStatus, { label: string; variant: 'success' | 'danger' | 'info' | 'warning' | 'secondary'; icon: LucideIcon; spin?: boolean }> = {
  uploaded: { label: 'Queued', variant: 'secondary', icon: Clock },
  processing: { label: 'Extracting', variant: 'info', icon: Loader2, spin: true },
  chunking: { label: 'Chunking', variant: 'info', icon: Loader2, spin: true },
  embedding: { label: 'Embedding', variant: 'info', icon: Loader2, spin: true },
  indexed: { label: 'Indexed', variant: 'success', icon: CheckCircle2 },
  failed: { label: 'Failed', variant: 'danger', icon: XCircle },
}
export function DocStatusBadge({ status, reason }: { status: DocStatus; reason?: string | null }) {
  const s = DOC_STATUS[status] ?? DOC_STATUS.uploaded
  const badge = (
    <Badge variant={s.variant}>
      <s.icon className={cn('size-3', s.spin && 'animate-spin')} aria-hidden />
      {s.label}
    </Badge>
  )
  return reason && status === 'failed' ? <Tooltip content={reason}>{badge}</Tooltip> : badge
}

const KB_STATUS = {
  empty: { label: 'Empty', variant: 'secondary', icon: CircleDashed },
  indexing: { label: 'Indexing', variant: 'info', icon: Loader2 },
  indexed: { label: 'Ready', variant: 'success', icon: CheckCircle2 },
  attention: { label: 'Needs attention', variant: 'warning', icon: AlertTriangle },
} as const
export function KBStatusBadge({ status }: { status: KnowledgeBase['indexing_status'] }) {
  const s = KB_STATUS[status] ?? KB_STATUS.empty
  return (
    <Badge variant={s.variant}>
      <s.icon className={cn('size-3', status === 'indexing' && 'animate-spin')} aria-hidden />
      {s.label}
    </Badge>
  )
}

/** Knowledge base picker, loaded from the API. */
export function KBSelect({ value, onChange, className, allowAll, placeholder = 'Select knowledge base' }: { value?: string; onChange: (id: string) => void; className?: string; allowAll?: boolean; placeholder?: string }) {
  const { data, loading } = useApi<Page<KnowledgeBase>>('/knowledge-bases', { page_size: 100 })
  const items = data?.items ?? []
  React.useEffect(() => {
    if (!allowAll && !value && items.length) onChange(items[0]!.id)
  }, [items, value, allowAll, onChange])
  const options = [
    ...(allowAll ? [{ value: 'all', label: 'All knowledge bases' }] : []),
    ...items.map((k) => ({ value: k.id, label: `${k.name}${k.chunk_count ? '' : ' (empty)'}` })),
  ]
  if (loading) return <Skeleton className={cn('h-9 w-56', className)} />
  return <Select ariaLabel="Knowledge base" className={className} value={value || (allowAll ? 'all' : undefined)} onValueChange={onChange} options={options} placeholder={items.length ? placeholder : 'No knowledge bases yet'} disabled={!items.length} />
}

export function LoadingRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  )
}

export function Highlight({ text, terms }: { text: string; terms: string[] }) {
  const clean = terms.filter((t) => t.length > 2)
  if (!clean.length) return <>{text}</>
  const re = new RegExp(`(${clean.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  return (
    <>
      {text.split(re).map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="hl">
            {part}
          </mark>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        ),
      )}
    </>
  )
}

export function KeyValue({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium break-all">{value}</span>
    </div>
  )
}
