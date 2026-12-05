import { ArrowLeft, Boxes, Database, FileText, HardDrive, MessageSquare, Pencil, RefreshCw, Search, Trash2, Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { ChartCard, SimpleBarChart } from '@/components/charts'
import { ErrorState, KBStatusBadge, StatCard } from '@/components/common'
import { Button } from '@/components/ui/button'
import { confirmDialog } from '@/components/ui/overlays'
import { Skeleton } from '@/components/ui/primitives'
import { DocumentTable } from '@/features/documents/DocumentTable'
import { UploadDialog } from '@/features/documents/UploadDialog'
import { KBFormDialog } from '@/features/kb/KBFormDialog'
import { useApi, useDocumentTitle } from '@/hooks'
import { api, getErrorMessage } from '@/services/api'
import type { KnowledgeBase } from '@/types'
import { FILE_TYPE_LABEL, formatBytes, formatDate } from '@/utils'

export default function KnowledgeBaseDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [poll, setPoll] = useState<number | undefined>()
  const { data: kb, loading, error, refetch } = useApi<KnowledgeBase>(`/knowledge-bases/${id}`, undefined, { pollMs: poll })
  useEffect(() => setPoll(kb?.indexing_status === 'indexing' ? 4000 : undefined), [kb])
  useDocumentTitle(kb?.name ?? 'Knowledge Base')
  const [upload, setUpload] = useState(false)
  const [edit, setEdit] = useState(false)
  const [tableKey, setTableKey] = useState(0)

  if (error) return <ErrorState message={error} onRetry={() => void refetch()} />
  if (loading && !kb) return <Skeleton className="h-64" />
  if (!kb) return null

  const remove = async () => {
    if (!(await confirmDialog({ title: `Delete “${kb.name}”?`, description: 'All documents, chunks and vectors in this knowledge base will be permanently deleted.', destructive: true, confirmText: 'Delete', typeToConfirm: kb.name }))) return
    try {
      await api.delete(`/knowledge-bases/${kb.id}`)
      toast.success('Knowledge base deleted')
      navigate('/knowledge-bases')
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }
  const reindex = async () => {
    try {
      const { data } = await api.post(`/knowledge-bases/${kb.id}/reindex`)
      toast.success(`Re-indexing ${data.queued_jobs} document(s)`)
      void refetch()
      setTableKey((k) => k + 1)
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }

  return (
    <div className="space-y-6">
      <Link to="/knowledge-bases" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Knowledge bases</Link>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-primary/10 p-3 text-primary"><Database className="size-6" /></div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{kb.name}</h1>
              <KBStatusBadge status={kb.indexing_status} />
            </div>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{kb.description || 'No description'}</p>
            <p className="mt-1 text-xs text-muted-foreground">Created {formatDate(kb.created_at)}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setUpload(true)}><Upload /> Upload</Button>
          <Button variant="outline" onClick={() => navigate(`/chat?kb=${kb.id}`)} disabled={!kb.chunk_count}><MessageSquare /> Chat</Button>
          <Button variant="outline" onClick={() => navigate(`/search?kb=${kb.id}`)} disabled={!kb.chunk_count}><Search /> Search</Button>
          <Button variant="outline" onClick={() => setEdit(true)}><Pencil /> Edit</Button>
          <Button variant="outline" onClick={reindex} disabled={!kb.document_count}><RefreshCw /> Re-index</Button>
          <Button variant="outline" onClick={remove} className="text-danger"><Trash2 /> Delete</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="Documents" value={kb.document_count} icon={FileText} hint={`${kb.indexed_count} indexed · ${kb.failed_count} failed`} />
        <StatCard label="Chunks" value={kb.chunk_count} icon={Boxes} />
        <StatCard label="Storage" value={formatBytes(kb.total_size)} icon={HardDrive} />
        <StatCard label="Queries" value={kb.query_count ?? 0} icon={Search} />
        <StatCard label="Conversations" value={kb.conversation_count ?? 0} icon={MessageSquare} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <h2 className="mb-3 text-sm font-semibold">Documents</h2>
          <DocumentTable key={tableKey} knowledgeBaseId={kb.id} compact onChanged={() => void refetch()} />
        </div>
        <ChartCard title="Format distribution" empty={!kb.format_distribution?.length} emptyText="Upload documents to see formats.">
          <SimpleBarChart horizontal data={(kb.format_distribution ?? []).map((f) => ({ ...f, label: FILE_TYPE_LABEL[f.type] ?? f.type }))} xKey="label" yKey="count" label="Documents" />
        </ChartCard>
      </div>

      <UploadDialog open={upload} onOpenChange={setUpload} knowledgeBaseId={kb.id} onUploaded={() => { void refetch(); setTableKey((k) => k + 1) }} />
      <KBFormDialog open={edit} onOpenChange={setEdit} kb={kb} onSaved={() => void refetch()} />
    </div>
  )
}
