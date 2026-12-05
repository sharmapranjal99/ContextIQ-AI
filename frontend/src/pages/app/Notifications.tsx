import { Bell, CheckCheck, CheckCircle2, Info, Trash2, XCircle } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { EmptyState, ErrorState, LoadingRows, PageHeader, Pagination } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, Tabs, TabsList, TabsTrigger } from '@/components/ui/primitives'
import { useApi, useDocumentTitle } from '@/hooks'
import { api, getErrorMessage } from '@/services/api'
import { useUI } from '@/store/ui'
import type { Notification, Page } from '@/types'
import { cn, formatDateTime } from '@/utils'

export default function Notifications() {
  useDocumentTitle('Notifications')
  const navigate = useNavigate()
  const setUnread = useUI((s) => s.setUnread)
  const [filter, setFilter] = useState('all')
  const [page, setPage] = useState(1)
  const { data, loading, error, refetch } = useApi<Page<Notification> & { unread: number }>('/notifications', { unread_only: filter === 'unread', page, page_size: 20 })
  const sync = async () => { await refetch(true); const r = await api.get('/notifications/unread-count'); setUnread(r.data.unread) }
  const icon = (t: string) => (t.includes('failed') ? <XCircle className="size-5 text-danger" /> : t === 'account' ? <Info className="size-5 text-info" /> : <CheckCircle2 className="size-5 text-success" />)
  return (
    <>
      <PageHeader title="Notifications" icon={Bell} description="Indexing results, evaluation runs and account events."
        actions={<Button variant="outline" disabled={!data?.unread} onClick={async () => { try { await api.post('/notifications/read-all'); toast.success('All marked as read'); void sync() } catch (e) { toast.error(getErrorMessage(e)) } }}><CheckCheck /> Mark all as read</Button>} />
      <Tabs value={filter} onValueChange={(v) => { setFilter(v); setPage(1) }} className="mb-4">
        <TabsList><TabsTrigger value="all">All</TabsTrigger><TabsTrigger value="unread">Unread {data?.unread ? `(${data.unread})` : ''}</TabsTrigger></TabsList>
      </Tabs>
      {error && <ErrorState message={error} onRetry={() => void refetch()} />}
      {loading && !data && <LoadingRows />}
      {data && !data.items.length && <EmptyState icon={Bell} title="No notifications" description="You'll be notified when documents finish indexing or evaluations complete." />}
      <div className="space-y-2">
        {data?.items.map((n) => (
          <Card key={n.id} className={cn('flex items-start gap-3 p-4', !n.read && 'border-primary/40 bg-primary/5')}>
            {icon(n.type)}
            <button className="min-w-0 flex-1 text-left cursor-pointer" onClick={async () => { if (!n.read) { await api.post(`/notifications/${n.id}/read`); void sync() } if (n.link) navigate(n.link) }}>
              <div className="flex items-center gap-2 font-medium">{n.title}{!n.read && <span className="size-2 rounded-full bg-primary" aria-label="unread" />}</div>
              <div className="text-sm text-muted-foreground">{n.message}</div>
              <div className="mt-1 text-xs text-muted-foreground">{formatDateTime(n.created_at)}</div>
            </button>
            <div className="flex gap-1">
              {!n.read && <Button variant="ghost" size="sm" onClick={async () => { await api.post(`/notifications/${n.id}/read`); void sync() }}>Mark read</Button>}
              <Button variant="ghost" size="icon-sm" aria-label="Delete notification" onClick={async () => { await api.delete(`/notifications/${n.id}`); void sync() }}><Trash2 /></Button>
            </div>
          </Card>
        ))}
      </div>
      {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
    </>
  )
}
