import { ArrowDown, ArrowUp, Download, ExternalLink, FileText, MoreVertical, Pencil, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { DocStatusBadge, EmptyState, ErrorState, LoadingRows, Pagination, SearchInput } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Select, confirmDialog } from '@/components/ui/overlays'
import { Card, Input, Label } from '@/components/ui/primitives'
import { useApi, useDebounce } from '@/hooks'
import { api, downloadFile, getErrorMessage } from '@/services/api'
import type { DocumentItem, Page } from '@/types'
import { FILE_TYPE_LABEL, cn, formatBytes, timeAgo } from '@/utils'

type SortKey = 'name' | 'size' | 'date' | 'status'

export function DocumentTable({ knowledgeBaseId, compact, onChanged }: { knowledgeBaseId?: string; compact?: boolean; onChanged?: () => void }) {
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('all')
  const [type, setType] = useState('all')
  const [sort, setSort] = useState<SortKey>('date')
  const [order, setOrder] = useState<'asc' | 'desc'>('desc')
  const [page, setPage] = useState(1)
  const dq = useDebounce(q)
  const params = { knowledge_base_id: knowledgeBaseId, q: dq, status, file_type: type, sort, order, page, page_size: compact ? 10 : 15 }
  const { data, loading, error, refetch } = useApi<Page<DocumentItem>>('/documents', params)
  const [renaming, setRenaming] = useState<DocumentItem | null>(null)
  const [newName, setNewName] = useState('')

  const active = data?.items.some((d) => !['indexed', 'failed'].includes(d.status))
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => {
      if (document.hidden) return
      void refetch(true)
      onChanged?.()
    }, 3000)
    return () => clearInterval(t)
  }, [active, refetch, onChanged])

  const toggleSort = (k: SortKey) => {
    if (sort === k) setOrder((o) => (o === 'asc' ? 'desc' : 'asc'))
    else {
      setSort(k)
      setOrder(k === 'name' ? 'asc' : 'desc')
    }
  }

  const act = async (fn: () => Promise<unknown>, success: string) => {
    try {
      await fn()
      toast.success(success)
      void refetch(true)
      onChanged?.()
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }

  const remove = async (d: DocumentItem) => {
    if (!(await confirmDialog({ title: `Delete “${d.file_name}”?`, description: 'The original file, its chunks and all of its vectors will be permanently deleted. Past answers keep their citation snapshot.', destructive: true, confirmText: 'Delete document' }))) return
    await act(() => api.delete(`/documents/${d.id}`), 'Document deleted')
  }

  const SortHead = ({ k, children, className }: { k: SortKey; children: React.ReactNode; className?: string }) => (
    <th scope="col" className={cn('px-3 py-2.5 font-medium', className)} aria-sort={sort === k ? (order === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button className="inline-flex items-center gap-1 hover:text-foreground cursor-pointer" onClick={() => toggleSort(k)}>
        {children}
        {sort === k && (order === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
      </button>
    </th>
  )

  return (
    <div>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1) }} placeholder="Search documents" className="sm:flex-1" />
        <Select ariaLabel="Filter by status" className="sm:w-40" value={status} onValueChange={(v) => { setStatus(v); setPage(1) }} options={[
          { value: 'all', label: 'All statuses' }, { value: 'indexed', label: 'Indexed' }, { value: 'processing', label: 'In progress' }, { value: 'failed', label: 'Failed' },
        ]} />
        <Select ariaLabel="Filter by type" className="sm:w-36" value={type} onValueChange={(v) => { setType(v); setPage(1) }} options={[
          { value: 'all', label: 'All types' }, ...Object.entries(FILE_TYPE_LABEL).map(([value, label]) => ({ value, label })),
        ]} />
      </div>
      {error && <ErrorState message={error} onRetry={() => void refetch()} />}
      {loading && !data && <LoadingRows />}
      {data && data.items.length === 0 && (
        dq || status !== 'all' || type !== 'all'
          ? <EmptyState icon={Search} title="No matching documents" description="Try a different search or filter." />
          : <EmptyState icon={FileText} title="No documents yet" description="Upload PDF, DOCX, TXT, Markdown or CSV files to start indexing." />
      )}
      {data && data.items.length > 0 && (
        <Card className="overflow-hidden">
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <SortHead k="name">Name</SortHead>
                  {!knowledgeBaseId && <th scope="col" className="hidden px-3 py-2.5 font-medium md:table-cell">Knowledge base</th>}
                  <SortHead k="status">Status</SortHead>
                  <th scope="col" className="hidden px-3 py-2.5 font-medium sm:table-cell">Chunks</th>
                  <SortHead k="size" className="hidden sm:table-cell">Size</SortHead>
                  <SortHead k="date" className="hidden lg:table-cell">Uploaded</SortHead>
                  <th scope="col" className="w-10 px-3 py-2.5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((d) => (
                  <tr key={d.id} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                    <td className="w-full min-w-40 max-w-0 px-3 py-2.5 sm:min-w-56">
                      <Link to={`/documents/${d.id}`} title={d.file_name} className="flex min-w-0 items-center gap-2 font-medium hover:text-primary">
                        <FileText className="size-4 shrink-0 text-muted-foreground" />
                        <span className="truncate">{d.file_name}</span>
                        <span className="shrink-0 text-[10px] font-normal uppercase text-muted-foreground">{d.file_type === 'markdown' ? 'MD' : (FILE_TYPE_LABEL[d.file_type] ?? d.file_type)}</span>
                      </Link>
                    </td>
                    {!knowledgeBaseId && <td className="hidden max-w-40 truncate px-3 py-2.5 text-muted-foreground md:table-cell">{d.knowledge_base_name}</td>}
                    <td className="px-3 py-2.5"><DocStatusBadge status={d.status} reason={d.failure_reason} /></td>
                    <td className="hidden whitespace-nowrap px-3 py-2.5 tabular-nums sm:table-cell">{d.chunk_count || '—'}</td>
                    <td className="hidden whitespace-nowrap px-3 py-2.5 tabular-nums text-muted-foreground sm:table-cell">{formatBytes(d.file_size)}</td>
                    <td className="hidden whitespace-nowrap px-3 py-2.5 text-muted-foreground lg:table-cell">{timeAgo(d.created_at)}</td>
                    <td className="px-3 py-2.5">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${d.file_name}`}><MoreVertical /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                          <DropdownMenuItem onSelect={() => navigate(`/documents/${d.id}`)}><ExternalLink /> Open details</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => { setRenaming(d); setNewName(d.file_name.replace(/\.[^.]+$/, '')) }}><Pencil /> Rename</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => void downloadFile(`/documents/${d.id}/download`, d.file_name)}><Download /> Download original</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => act(() => api.post(`/documents/${d.id}/reindex`), d.status === 'failed' ? 'Retrying indexing' : 'Re-indexing started')}><RefreshCw /> {d.status === 'failed' ? 'Retry indexing' : 'Re-index'}</DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem destructive onSelect={() => remove(d)}><Trash2 /> Delete</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}

      <Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent title="Rename document" description="The file extension is kept. Citations will show the new name.">
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault()
              if (!renaming || !newName.trim()) return
              await act(() => api.patch(`/documents/${renaming.id}`, { file_name: newName.trim() }), 'Document renamed')
              setRenaming(null)
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="doc-name">Name</Label>
              <Input id="doc-name" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={150} autoFocus />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenaming(null)}>Cancel</Button>
              <Button type="submit" disabled={!newName.trim()}>Rename</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
