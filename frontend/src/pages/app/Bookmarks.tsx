import { Bookmark as BookmarkIcon, ExternalLink, StickyNote, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { EmptyState, ErrorState, LoadingRows, PageHeader, Pagination, SearchInput } from '@/components/common'
import { Markdown } from '@/components/markdown/Markdown'
import { Button } from '@/components/ui/button'
import { confirmDialog } from '@/components/ui/overlays'
import { Badge, Card, Textarea } from '@/components/ui/primitives'
import { useApi, useDebounce, useDocumentTitle } from '@/hooks'
import { api, getErrorMessage } from '@/services/api'
import type { Bookmark, Page } from '@/types'
import { formatDateTime } from '@/utils'

function BookmarkCard({ b, onChanged }: { b: Bookmark; onChanged: () => void }) {
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState(b.note)
  const [expanded, setExpanded] = useState(false)
  const save = async () => {
    try { await api.patch(`/bookmarks/${b.id}`, { note }); toast.success('Note saved'); setEditing(false); onChanged() } catch (e) { toast.error(getErrorMessage(e)) }
  }
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {b.question && <div className="font-medium">Q: {b.question}</div>}
          <div className="mt-0.5 text-xs text-muted-foreground">{b.conversation_title} · {formatDateTime(b.created_at)}{b.model ? ` · ${b.model}` : ''}</div>
        </div>
        <div className="flex gap-1">
          <Button asChild size="sm" variant="ghost"><Link to={`/chat/${b.conversation_id}`}><ExternalLink /> Open chat</Link></Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing((e) => !e)}><StickyNote /> Note</Button>
          <Button size="icon-sm" variant="ghost" aria-label="Remove bookmark" onClick={async () => {
            if (!(await confirmDialog({ title: 'Remove bookmark?', destructive: true, confirmText: 'Remove' }))) return
            await api.delete(`/bookmarks/${b.id}`); toast.success('Bookmark removed'); onChanged()
          }}><Trash2 /></Button>
        </div>
      </div>
      <div className={expanded ? '' : 'max-h-48 overflow-hidden'}><Markdown content={b.content} className="mt-3" /></div>
      {b.content.length > 600 && <Button variant="link" size="sm" onClick={() => setExpanded((e) => !e)}>{expanded ? 'Show less' : 'Show more'}</Button>}
      {b.sources.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{b.sources.map((s) => <Badge key={s.label} variant="secondary">{s.label} · {s.file_name}{s.page_number ? ` p.${s.page_number}` : ''}</Badge>)}</div>}
      {editing ? (
        <div className="mt-3 space-y-2">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} placeholder="Add a note…" aria-label="Bookmark note" />
          <div className="flex gap-2"><Button size="sm" onClick={save}>Save note</Button><Button size="sm" variant="outline" onClick={() => { setEditing(false); setNote(b.note) }}>Cancel</Button></div>
        </div>
      ) : b.note && <div className="mt-3 rounded-lg border border-border bg-muted/40 p-3 text-sm"><StickyNote className="mr-1.5 inline size-3.5 text-primary" />{b.note}</div>}
    </Card>
  )
}

export default function Bookmarks() {
  useDocumentTitle('Bookmarks')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const dq = useDebounce(q)
  const { data, loading, error, refetch } = useApi<Page<Bookmark>>('/bookmarks', { q: dq, page, page_size: 10 })
  return (
    <>
      <PageHeader title="Bookmarks" icon={BookmarkIcon} description="Answers you saved, with their citations and your notes." />
      <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1) }} placeholder="Search bookmarks and notes" className="mb-4 max-w-md" />
      {error && <ErrorState message={error} onRetry={() => void refetch()} />}
      {loading && !data && <LoadingRows />}
      {data && !data.items.length && <EmptyState icon={BookmarkIcon} title={dq ? 'No matching bookmarks' : 'No bookmarks yet'} description="Use the bookmark button under any AI answer to save it here." />}
      <div className="space-y-3">{data?.items.map((b) => <BookmarkCard key={b.id} b={b} onChanged={() => void refetch(true)} />)}</div>
      {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
    </>
  )
}
