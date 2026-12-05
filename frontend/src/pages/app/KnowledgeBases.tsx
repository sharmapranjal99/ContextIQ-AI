import { Database, MessageSquare, MoreVertical, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { EmptyState, ErrorState, KBStatusBadge, PageHeader, Pagination, SearchInput } from '@/components/common'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Select, confirmDialog } from '@/components/ui/overlays'
import { Card, Skeleton } from '@/components/ui/primitives'
import { KBFormDialog } from '@/features/kb/KBFormDialog'
import { useApi, useDebounce, useDocumentTitle } from '@/hooks'
import { api, getErrorMessage } from '@/services/api'
import type { KnowledgeBase, Page } from '@/types'
import { formatBytes, timeAgo } from '@/utils'

export default function KnowledgeBases() {
  useDocumentTitle('Knowledge Bases')
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('all')
  const [sort, setSort] = useState('updated')
  const [page, setPage] = useState(1)
  const dq = useDebounce(q)
  const [poll, setPoll] = useState<number | undefined>()
  const { data, loading, error, refetch } = useApi<Page<KnowledgeBase>>('/knowledge-bases', { q: dq, status, sort, page, page_size: 12 }, { pollMs: poll })
  // Refresh automatically only while some knowledge base is still indexing.
  useEffect(() => setPoll(data?.items.some((k) => k.indexing_status === 'indexing') ? 4000 : undefined), [data])
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<KnowledgeBase | null>(null)

  const remove = async (kb: KnowledgeBase) => {
    const ok = await confirmDialog({
      title: `Delete “${kb.name}”?`,
      description: `This permanently deletes ${kb.document_count} document(s), ${kb.chunk_count} chunk(s) and their vectors. Conversations are kept but lose access to these sources.`,
      confirmText: 'Delete knowledge base',
      destructive: true,
      typeToConfirm: kb.name,
    })
    if (!ok) return
    try {
      await api.delete(`/knowledge-bases/${kb.id}`)
      toast.success('Knowledge base deleted')
      void refetch()
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }

  const reindex = async (kb: KnowledgeBase) => {
    try {
      const { data } = await api.post(`/knowledge-bases/${kb.id}/reindex`)
      toast.success(`Re-indexing ${data.queued_jobs} document(s)`)
      void refetch()
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }

  const hasFilters = !!dq || status !== 'all'

  return (
    <>
      <PageHeader
        title="Knowledge Bases"
        icon={Database}
        description="Independent, isolated collections of documents. Each one can be searched and chatted with separately."
        actions={<Button onClick={() => { setEditing(null); setFormOpen(true) }}><Plus /> New knowledge base</Button>}
      />
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1) }} placeholder="Search knowledge bases" className="sm:max-w-xs sm:flex-1" />
        <Select ariaLabel="Filter by status" className="sm:w-44" value={status} onValueChange={(v) => { setStatus(v); setPage(1) }} options={[
          { value: 'all', label: 'All statuses' }, { value: 'indexed', label: 'Ready' }, { value: 'indexing', label: 'Indexing' }, { value: 'attention', label: 'Needs attention' }, { value: 'empty', label: 'Empty' },
        ]} />
        <Select ariaLabel="Sort" className="sm:w-44" value={sort} onValueChange={setSort} options={[
          { value: 'updated', label: 'Recently updated' }, { value: 'created', label: 'Newest' }, { value: 'name', label: 'Name (A–Z)' },
        ]} />
      </div>

      {error && <ErrorState message={error} onRetry={() => void refetch()} />}
      {loading && !data && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-44" />)}</div>
      )}
      {data && data.items.length === 0 && (
        hasFilters ? (
          <EmptyState icon={Search} title="No matching knowledge bases" description="Try a different search or filter." />
        ) : (
          <EmptyState icon={Database} title="Create your first knowledge base" description="Group related documents — course notes, research papers, documentation — and ask questions across them." action={<Button onClick={() => setFormOpen(true)}><Plus /> Create knowledge base</Button>} />
        )
      )}
      {data && data.items.length > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.items.map((kb) => (
              <Card key={kb.id} className="group flex flex-col p-5 transition-shadow hover:shadow-md">
                <div className="flex items-start justify-between gap-2">
                  <Link to={`/knowledge-bases/${kb.id}`} className="flex min-w-0 items-center gap-3">
                    <div className="rounded-lg bg-primary/10 p-2 text-primary"><Database className="size-4" /></div>
                    <div className="min-w-0">
                      <h3 className="truncate font-semibold group-hover:text-primary">{kb.name}</h3>
                      <p className="text-xs text-muted-foreground">Updated {timeAgo(kb.updated_at)}</p>
                    </div>
                  </Link>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${kb.name}`}><MoreVertical /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuItem onSelect={() => navigate(`/chat?kb=${kb.id}`)}><MessageSquare /> Chat</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => navigate(`/search?kb=${kb.id}`)}><Search /> Search</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => { setEditing(kb); setFormOpen(true) }}><Pencil /> Edit</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => reindex(kb)} disabled={!kb.document_count}><RefreshCw /> Re-index</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem destructive onSelect={() => remove(kb)}><Trash2 /> Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <p className="mt-3 line-clamp-2 min-h-10 text-sm text-muted-foreground">{kb.description || 'No description'}</p>
                <div className="mt-4 grid grid-cols-3 gap-2 border-t border-border pt-4 text-center">
                  <div><div className="text-sm font-semibold tabular-nums">{kb.document_count}</div><div className="text-[11px] text-muted-foreground">Documents</div></div>
                  <div><div className="text-sm font-semibold tabular-nums">{kb.chunk_count}</div><div className="text-[11px] text-muted-foreground">Chunks</div></div>
                  <div><div className="text-sm font-semibold tabular-nums">{formatBytes(kb.total_size)}</div><div className="text-[11px] text-muted-foreground">Size</div></div>
                </div>
                <div className="mt-4 flex items-center justify-between">
                  <KBStatusBadge status={kb.indexing_status} />
                  <Button asChild size="sm" variant="ghost"><Link to={`/knowledge-bases/${kb.id}`}>Open</Link></Button>
                </div>
              </Card>
            ))}
          </div>
          <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
        </>
      )}
      <KBFormDialog open={formOpen} onOpenChange={setFormOpen} kb={editing} onSaved={(saved) => (editing ? void refetch() : navigate(`/knowledge-bases/${saved.id}`))} />
    </>
  )
}
