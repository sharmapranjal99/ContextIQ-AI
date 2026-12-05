import { Download, History, MessageSquare, MoreVertical, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { EmptyState, ErrorState, KBSelect, LoadingRows, PageHeader, Pagination, SearchInput } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, confirmDialog } from '@/components/ui/overlays'
import { Card, Input } from '@/components/ui/primitives'
import { useApi, useDebounce, useDocumentTitle } from '@/hooks'
import { api, downloadFile, getErrorMessage } from '@/services/api'
import type { Conversation, Page } from '@/types'
import { formatDateTime, timeAgo } from '@/utils'

export default function ChatHistory() {
  useDocumentTitle('Chat History')
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [kb, setKb] = useState('all')
  const [page, setPage] = useState(1)
  const dq = useDebounce(q)
  const { data, loading, error, refetch } = useApi<Page<Conversation>>('/conversations', { q: dq, knowledge_base_id: kb !== 'all' ? kb : undefined, page, page_size: 15 })
  const [renaming, setRenaming] = useState<Conversation | null>(null)
  const [title, setTitle] = useState('')

  const remove = async (c: Conversation) => {
    if (!(await confirmDialog({ title: 'Delete conversation?', description: `“${c.title}” and all its messages, feedback and bookmarks will be deleted.`, destructive: true, confirmText: 'Delete' }))) return
    try { await api.delete(`/conversations/${c.id}`); toast.success('Conversation deleted'); void refetch(true) } catch (e) { toast.error(getErrorMessage(e)) }
  }

  return (
    <>
      <PageHeader title="Chat History" icon={History} description="Search, rename, export or continue previous conversations. Sources and retrieval metadata are preserved." actions={<Button onClick={() => navigate('/chat')}><MessageSquare /> New chat</Button>} />
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1) }} placeholder="Search titles and message text" className="sm:flex-1" />
        <KBSelect allowAll value={kb} onChange={(v) => { setKb(v); setPage(1) }} className="sm:w-60" />
      </div>
      {error && <ErrorState message={error} onRetry={() => void refetch()} />}
      {loading && !data && <LoadingRows />}
      {data && !data.items.length && <EmptyState icon={History} title={dq ? 'No matching conversations' : 'No conversations yet'} description={dq ? 'Try different words.' : 'Your AI Chat conversations will appear here.'} action={!dq && <Button onClick={() => navigate('/chat')}>Start a chat</Button>} />}
      <div className="space-y-2">
        {data?.items.map((c) => (
          <Card key={c.id} className="flex items-center gap-3 p-4 hover:bg-muted/30">
            <MessageSquare className="size-5 shrink-0 text-primary" />
            <Link to={`/chat/${c.id}`} className="min-w-0 flex-1">
              <div className="truncate font-medium">{c.title}</div>
              <div className="text-xs text-muted-foreground">{c.knowledge_base_name ?? 'Deleted knowledge base'} · {c.message_count} messages · updated {timeAgo(c.updated_at)} · created {formatDateTime(c.created_at)}</div>
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Actions for ${c.title}`}><MoreVertical /></Button></DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => navigate(`/chat/${c.id}`)}><MessageSquare /> Continue</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { setRenaming(c); setTitle(c.title) }}><Pencil /> Rename</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void downloadFile(`/conversations/${c.id}/export`, 'conversation.md', { params: { format: 'markdown' } })}><Download /> Export Markdown</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void downloadFile(`/conversations/${c.id}/export`, 'conversation.json', { params: { format: 'json' } })}><Download /> Export JSON</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem destructive onSelect={() => remove(c)}><Trash2 /> Delete</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </Card>
        ))}
      </div>
      {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
      <Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent title="Rename conversation">
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault()
            if (!renaming || !title.trim()) return
            try { await api.patch(`/conversations/${renaming.id}`, { title: title.trim() }); setRenaming(null); void refetch(true) } catch (err) { toast.error(getErrorMessage(err)) }
          }}>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} aria-label="Title" autoFocus />
            <DialogFooter><Button type="button" variant="outline" onClick={() => setRenaming(null)}>Cancel</Button><Button type="submit">Save</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
