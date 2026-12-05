import { Activity, AlertTriangle, Boxes, Database, FileText, ShieldCheck, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ChartCard, SimpleBarChart } from '@/components/charts'
import { ErrorState, PageHeader, StatCard } from '@/components/common'
import { Badge, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives'
import { useApi, useDocumentTitle } from '@/hooks'
import type { Page } from '@/types'
import { formatDateTime } from '@/utils'

interface Stats { users: { total: number; active_7d: number; disabled: number; admins: number }; documents: number; knowledge_bases: number; chunks: number; queries: number; failed_jobs: number; api_errors_by_day: { date: string; count: number }[]; query_failures: { code: string; count: number }[] }
interface Log { id: string; event: string; level: string; category: string; details: Record<string, unknown>; created_at: string }
interface FailedJob { id: string; user_email?: string; error: string; created_at: string; type: string }

export default function AdminDashboard() {
  useDocumentTitle('Admin')
  const { data: s, loading, error, refetch } = useApi<Stats>('/admin/stats')
  const { data: logs } = useApi<Page<Log>>('/admin/logs', { page_size: 12 })
  const { data: jobs } = useApi<Page<FailedJob>>('/admin/failed-jobs', { page_size: 8 })
  if (error) return <ErrorState message={error} onRetry={() => void refetch()} />
  return (
    <div className="space-y-6">
      <PageHeader title="Admin Dashboard" icon={ShieldCheck} description="Aggregate system metrics. Admins cannot view users' document contents or conversations." />
      {loading || !s ? <Skeleton className="h-40" /> : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <StatCard label="Registered users" value={s.users.total} icon={Users} hint={`${s.users.admins} admin · ${s.users.disabled} disabled`} />
          <StatCard label="Active users (7d)" value={s.users.active_7d} icon={Activity} />
          <StatCard label="Documents" value={s.documents} icon={FileText} />
          <StatCard label="Knowledge bases" value={s.knowledge_bases} icon={Database} />
          <StatCard label="Indexed chunks" value={s.chunks} icon={Boxes} />
          <StatCard label="Total queries" value={s.queries} icon={Activity} hint={`${s.failed_jobs} failed indexing jobs`} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="API errors (5xx) per day" description="Last 30 days" empty={!s?.api_errors_by_day.length} emptyText="No server errors recorded.">
          <SimpleBarChart data={s?.api_errors_by_day ?? []} xKey="date" yKey="count" label="Errors" color="var(--series-8)" />
        </ChartCard>
        <ChartCard title="Failed queries by reason" description="Last 30 days" empty={!s?.query_failures.length} emptyText="No failed queries.">
          <SimpleBarChart horizontal data={s?.query_failures ?? []} xKey="code" yKey="count" label="Failures" />
        </ChartCard>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle className="flex items-center gap-2"><AlertTriangle className="size-4 text-warning" /> Failed indexing jobs</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {!jobs?.items.length && <p className="py-6 text-center text-sm text-muted-foreground">No failed jobs.</p>}
            {jobs?.items.map((j) => (
              <div key={j.id} className="rounded-lg border border-border p-3 text-sm">
                <div className="flex justify-between gap-2"><span className="truncate font-medium">{j.user_email ?? 'deleted user'}</span><span className="shrink-0 text-xs text-muted-foreground">{formatDateTime(j.created_at)}</span></div>
                <p className="mt-1 text-xs text-danger">{j.error}</p>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>System activity log</CardTitle><Link to="/admin/health" className="text-xs text-primary hover:underline">System health</Link></CardHeader>
          <CardContent className="space-y-1.5">
            {!logs?.items.length && <p className="py-6 text-center text-sm text-muted-foreground">No activity yet.</p>}
            {logs?.items.map((l) => (
              <div key={l.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="flex min-w-0 items-center gap-2"><Badge variant={l.level === 'error' ? 'danger' : l.level === 'warning' ? 'warning' : 'secondary'}>{l.level}</Badge><span className="truncate font-mono">{l.event}</span></span>
                <span className="shrink-0 text-muted-foreground">{formatDateTime(l.created_at)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
