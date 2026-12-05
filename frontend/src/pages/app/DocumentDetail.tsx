import { AlertTriangle, ArrowLeft, Boxes, Copy, Download, Eye, FileText, Info, RefreshCw, Timer, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { DocStatusBadge, EmptyState, ErrorState, Highlight, KeyValue, LoadingRows, Pagination, SearchInput } from '@/components/common'
import { Button } from '@/components/ui/button'
import { confirmDialog } from '@/components/ui/overlays'
import { Badge, Card, CardContent, CardHeader, CardTitle, Progress, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives'
import { useApi, useDebounce, useDocumentTitle } from '@/hooks'
import { api, downloadFile, getErrorMessage } from '@/services/api'
import type { ChunkItem, DocumentItem, Page } from '@/types'
import { FILE_TYPE_LABEL, formatBytes, formatDateTime, ms } from '@/utils'

function OriginalPreview({ doc }: { doc: DocumentItem }) {
  const [url, setUrl] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (doc.file_type !== 'pdf') return
    let u: string | null = null
    api.get(`/documents/${doc.id}/download`, { responseType: 'blob' })
      .then((r) => {
        u = URL.createObjectURL(new Blob([r.data as Blob], { type: 'application/pdf' }))
        setUrl(u)
      })
      .catch((e) => setErr(getErrorMessage(e)))
    return () => {
      if (u) URL.revokeObjectURL(u)
    }
  }, [doc.id, doc.file_type])
  if (doc.file_type !== 'pdf') {
    return <p className="text-sm text-muted-foreground">An inline preview of the original file is available for PDFs. For {FILE_TYPE_LABEL[doc.file_type]} files, see the extracted text tab or download the original.</p>
  }
  if (err) return <ErrorState message={err} />
  if (!url) return <Skeleton className="h-[70vh]" />
  return <iframe title={`Preview of ${doc.file_name}`} src={url} className="h-[70vh] w-full rounded-lg border border-border bg-white" />
}

function ChunkList({ docId }: { docId: string }) {
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const dq = useDebounce(q)
  const { data, loading } = useApi<Page<ChunkItem>>(`/documents/${docId}/chunks`, { q: dq, page, page_size: 10 })
  return (
    <div>
      <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1) }} placeholder="Search within chunks" className="mb-3 max-w-sm" />
      {loading && !data && <LoadingRows />}
      {data && !data.items.length && <EmptyState icon={Boxes} title="No chunks" description={dq ? 'No chunk matches this search.' : 'This document has no indexed chunks yet.'} />}
      <div className="space-y-2">
        {data?.items.map((c) => (
          <Card key={c.chunk_id} className="p-4">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Badge variant="secondary">#{c.chunk_index}</Badge>
              {c.page_number && <span>Page {c.page_number}</span>}
              <span>{c.char_count} chars</span>
              <span>~{c.token_estimate} tokens (estimate)</span>
              <button className="ml-auto inline-flex items-center gap-1 hover:text-foreground cursor-pointer" onClick={() => { void navigator.clipboard.writeText(c.text); toast.success('Chunk copied') }}>
                <Copy className="size-3" /> Copy
              </button>
              <Link to={`/chunks?chunk=${encodeURIComponent(c.chunk_id)}`} className="hover:text-foreground">Inspect →</Link>
            </div>
            <p className="whitespace-pre-wrap text-sm leading-relaxed"><Highlight text={c.text} terms={dq ? [dq] : []} /></p>
          </Card>
        ))}
      </div>
      {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
    </div>
  )
}

export default function DocumentDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [poll, setPoll] = useState<number | undefined>(undefined)
  const { data: doc, loading, error, refetch } = useApi<DocumentItem>(`/documents/${id}`, undefined, { pollMs: poll })
  useDocumentTitle(doc?.file_name ?? 'Document')
  const processing = !!doc && !['indexed', 'failed'].includes(doc.status)
  useEffect(() => setPoll(processing ? 1500 : undefined), [processing])

  if (error) return <ErrorState message={error} onRetry={() => void refetch()} />
  if (loading && !doc) return <Skeleton className="h-64" />
  if (!doc) return null

  const reindex = async () => {
    try {
      await api.post(`/documents/${doc.id}/reindex`)
      toast.success(doc.status === 'failed' ? 'Retrying indexing' : 'Re-indexing started')
      void refetch()
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }
  const remove = async () => {
    if (!(await confirmDialog({ title: `Delete “${doc.file_name}”?`, description: 'This removes the original file, all chunks and vectors.', destructive: true, confirmText: 'Delete' }))) return
    try {
      await api.delete(`/documents/${doc.id}`)
      toast.success('Document deleted')
      navigate(-1)
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }
  const meta = doc.extraction_metadata ?? {}
  const timings = doc.processing_timings_ms ?? {}

  return (
    <div className="space-y-6">
      <Link to={`/knowledge-bases/${doc.knowledge_base_id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> {doc.knowledge_base_name ?? 'Knowledge base'}</Link>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="rounded-xl bg-primary/10 p-3 text-primary"><FileText className="size-6" /></div>
          <div className="min-w-0">
            <h1 className="break-all text-xl font-semibold tracking-tight">{doc.file_name}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <DocStatusBadge status={doc.status} reason={doc.failure_reason} />
              <span>{FILE_TYPE_LABEL[doc.file_type]}</span>·<span>{formatBytes(doc.file_size)}</span>·<span>Uploaded {formatDateTime(doc.created_at)}</span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void downloadFile(`/documents/${doc.id}/download`, doc.file_name)}><Download /> Download</Button>
          <Button variant="outline" onClick={reindex} disabled={processing}><RefreshCw /> {doc.status === 'failed' ? 'Retry' : 'Re-index'}</Button>
          <Button variant="outline" className="text-danger" onClick={remove}><Trash2 /> Delete</Button>
        </div>
      </div>

      {processing && (
        <Card className="p-4">
          <div className="mb-2 flex justify-between text-sm"><span className="font-medium capitalize">{doc.latest_job?.stage ?? doc.status}…</span><span className="tabular-nums text-muted-foreground">{doc.latest_job?.progress ?? 0}%</span></div>
          <Progress value={doc.latest_job?.progress ?? 0} />
          <p className="mt-2 text-xs text-muted-foreground">Uploaded → Extracting text → Chunking → Embedding (local CPU) → Indexed</p>
        </Card>
      )}
      {doc.status === 'failed' && (
        <div role="alert" className="flex gap-3 rounded-xl border border-danger/30 bg-danger/5 p-4 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
          <div><div className="font-medium">Indexing failed</div><p className="mt-0.5 text-muted-foreground">{doc.failure_reason}</p></div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader><CardTitle className="flex items-center gap-2"><Info className="size-4" /> Metadata</CardTitle></CardHeader>
          <CardContent className="divide-y divide-border/60">
            <KeyValue label="Chunks" value={doc.chunk_count} />
            <KeyValue label="Characters" value={doc.char_count?.toLocaleString() ?? '—'} />
            {'page_count' in meta && <KeyValue label="Pages" value={String(meta.page_count)} />}
            {'rows' in meta && <KeyValue label="CSV rows" value={String(meta.rows)} />}
            <KeyValue label="Chunk size / overlap" value={`${doc.chunk_size} / ${doc.chunk_overlap}`} />
            <KeyValue label="Embedding model" value={doc.embedding_model?.split('/').pop() ?? '—'} />
            <KeyValue label="Dimension" value={doc.embedding_dimension ?? '—'} />
            <KeyValue label="Indexed at" value={formatDateTime(doc.indexed_at)} />
            <KeyValue label="SHA-256" value={<span className="font-mono text-[11px]">{doc.file_hash.slice(0, 16)}…</span>} />
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="flex items-center gap-2"><Timer className="size-4" /> Processing timings</CardTitle></CardHeader>
          <CardContent>
            {Object.keys(timings).length === 0 ? (
              <p className="text-sm text-muted-foreground">Timings appear after indexing completes.</p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {Object.entries(timings).map(([k, v]) => (
                  <div key={k} className="rounded-lg border border-border p-3">
                    <div className="text-xs capitalize text-muted-foreground">{k.replace('_ms', '')}</div>
                    <div className="mt-1 font-semibold tabular-nums">{ms(v)}</div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="chunks">
        <TabsList>
          <TabsTrigger value="chunks"><Boxes className="size-3.5" /> Chunks</TabsTrigger>
          <TabsTrigger value="text"><FileText className="size-3.5" /> Extracted text</TabsTrigger>
          <TabsTrigger value="preview"><Eye className="size-3.5" /> Original</TabsTrigger>
        </TabsList>
        <TabsContent value="chunks" className="mt-4"><ChunkList docId={doc.id} /></TabsContent>
        <TabsContent value="text" className="mt-4">
          <Card className="p-4">
            {doc.text_preview ? (
              <>
                <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap font-sans text-sm leading-relaxed">{doc.text_preview}</pre>
                {doc.text_truncated && <p className="mt-3 text-xs text-muted-foreground">Preview truncated to the first 50,000 characters.</p>}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Extracted text will be available after indexing.</p>
            )}
          </Card>
        </TabsContent>
        <TabsContent value="preview" className="mt-4"><OriginalPreview doc={doc} /></TabsContent>
      </Tabs>
    </div>
  )
}
