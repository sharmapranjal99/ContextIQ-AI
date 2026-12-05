import { ArrowRight, Boxes, Brain, Cpu, Database, FileSearch, FileText, GitBranch, Layers, ListOrdered, MessageSquareQuote, Scissors, Search, Sparkles, Upload, Wand2, type LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState, PageHeader } from '@/components/common'
import { Badge, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives'
import { STAGE_INFO, TraceView } from '@/features/pipeline/TraceView'
import { useApi, useDocumentTitle } from '@/hooks'
import type { DocumentItem, Page, TraceStage } from '@/types'
import { cn, ms, timeAgo } from '@/utils'

interface Node {
  key: string
  label: string
  icon: LucideIcon
  info: string
  timingKey?: string | string[]
}

const INGEST: Node[] = [
  { key: 'upload', label: 'Document upload', icon: Upload, info: 'File type, size and magic bytes are validated; a SHA-256 hash detects duplicates; the original is stored in MongoDB GridFS.' },
  { key: 'extract', label: 'Text extraction', icon: FileSearch, info: 'PyMuPDF (PDF, per page), python-docx (paragraphs + tables), CSV rows become “column: value” lines. Scanned PDFs are reported as needing OCR.', timingKey: 'extraction_ms' },
  { key: 'clean', label: 'Cleaning', icon: Wand2, info: 'Unicode normalisation, control-character removal, de-hyphenation and re-joining of hard-wrapped PDF lines.' },
  { key: 'chunk', label: 'Chunking', icon: Scissors, info: 'RecursiveCharacterTextSplitter splits on paragraph → line → sentence → word boundaries: 800 chars with 150 overlap by default, never across pages.', timingKey: 'chunking_ms' },
  { key: 'embed', label: 'Embeddings', icon: Cpu, info: 'all-MiniLM-L6-v2 converts each chunk into a normalised 384-dimensional vector locally on the CPU, in batches.', timingKey: 'embedding_ms' },
  { key: 'store', label: 'Vector database', icon: Database, info: 'Vectors + metadata (user, knowledge base, document, page, chunk index) are upserted into ChromaDB; chunk text and metadata go to MongoDB.', timingKey: 'storage_ms' },
]

const QUERY: Node[] = [
  { key: 'query', label: 'User query', icon: MessageSquareQuote, info: STAGE_INFO.query! },
  { key: 'embedding', label: 'Query embedding', icon: Cpu, info: STAGE_INFO.embedding!, timingKey: 'embedding' },
  { key: 'search', label: 'Vector + keyword search', icon: Search, info: `${STAGE_INFO.vector_search} ${STAGE_INFO.keyword_search}`, timingKey: ['vector_search', 'keyword_search', 'fusion'] },
  { key: 'retrieval', label: 'Retrieval & threshold', icon: Layers, info: STAGE_INFO.threshold!, timingKey: 'threshold' },
  { key: 'rerank', label: 'Reranking', icon: ListOrdered, info: STAGE_INFO.rerank!, timingKey: 'rerank' },
  { key: 'context', label: 'Context building', icon: Boxes, info: STAGE_INFO.context!, timingKey: ['context', 'prompt'] },
  { key: 'llm', label: 'Groq LLM', icon: Brain, info: STAGE_INFO.llm!, timingKey: 'llm' },
  { key: 'answer', label: 'Grounded answer', icon: Sparkles, info: STAGE_INFO.citations!, timingKey: 'citations' },
]

interface TraceSummary {
  id: string
  question: string | null
  source: string
  status: string
  mode: string
  retrieved_count: number
  total_ms: number | null
  created_at: string
}
interface TraceDetail extends TraceSummary {
  trace: TraceStage[]
}

function Flow({ nodes, selected, onSelect, status }: { nodes: Node[]; selected: string | null; onSelect: (k: string) => void; status: (n: Node) => { state: 'completed' | 'skipped' | 'failed' | 'idle' | 'stopped'; ms: number | null } }) {
  return (
    <div className="flex flex-wrap items-stretch gap-2">
      {nodes.map((n, i) => {
        const st = status(n)
        return (
          <div key={n.key} className="flex items-center gap-2">
            <button
              onClick={() => onSelect(n.key)}
              aria-pressed={selected === n.key}
              className={cn(
                'flex w-36 flex-col items-start gap-1.5 rounded-xl border bg-card p-3 text-left transition-all hover:border-primary/60 cursor-pointer',
                selected === n.key ? 'border-primary ring-2 ring-primary/25' : 'border-border',
                st.state === 'skipped' && 'opacity-55',
                st.state === 'failed' && 'border-danger/60',
              )}
            >
              <span className={cn('rounded-lg p-1.5', st.state === 'completed' ? 'bg-success/15 text-success' : st.state === 'failed' ? 'bg-danger/15 text-danger' : 'bg-primary/10 text-primary')}>
                <n.icon className="size-4" />
              </span>
              <span className="text-xs font-medium leading-tight">{n.label}</span>
              <span className="text-[10.5px] tabular-nums text-muted-foreground">{st.ms != null ? ms(st.ms) : st.state === 'idle' ? '—' : st.state}</span>
            </button>
            {i < nodes.length - 1 && <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
          </div>
        )
      })}
    </div>
  )
}

export default function PipelineExplorer() {
  useDocumentTitle('Pipeline Explorer')
  const { data: traces, loading } = useApi<Page<TraceSummary>>('/rag/traces', { page_size: 15 })
  const [traceId, setTraceId] = useState<string | null>(null)
  const { data: trace } = useApi<TraceDetail>(traceId ? `/rag/traces/${traceId}` : null)
  const { data: lastDocs } = useApi<Page<DocumentItem>>('/documents', { status: 'indexed', page_size: 1, sort: 'date' })
  const lastDocId = lastDocs?.items[0]?.id
  const { data: lastDoc } = useApi<DocumentItem>(lastDocId ? `/documents/${lastDocId}` : null)
  const [selIngest, setSelIngest] = useState<string | null>('chunk')
  const [selQuery, setSelQuery] = useState<string | null>('search')

  useEffect(() => {
    if (!traceId && traces?.items[0]) setTraceId(traces.items[0].id)
  }, [traces, traceId])

  const stageMap = new Map((trace?.trace ?? []).map((s) => [s.key, s]))
  const queryStatus = (n: Node) => {
    if (!trace) return { state: 'idle' as const, ms: null }
    const keys = n.timingKey ? (Array.isArray(n.timingKey) ? n.timingKey : [n.timingKey]) : [n.key]
    const stages = keys.map((k) => stageMap.get(k)).filter(Boolean) as TraceStage[]
    if (!stages.length) return { state: 'idle' as const, ms: null }
    const total = stages.reduce((a, s) => a + (s.duration_ms ?? 0), 0)
    const state = stages.some((s) => s.status === 'failed') ? 'failed' : stages.every((s) => s.status === 'skipped') ? 'skipped' : stages.some((s) => s.status === 'stopped') ? 'stopped' : 'completed'
    return { state, ms: stages.some((s) => s.duration_ms != null) ? total : null } as const
  }
  const timings = lastDoc?.processing_timings_ms ?? {}
  const ingestStatus = (n: Node) => {
    if (!lastDoc) return { state: 'idle' as const, ms: null }
    const k = typeof n.timingKey === 'string' ? n.timingKey : null
    return { state: 'completed' as const, ms: k && timings[k] != null ? timings[k]! : null }
  }
  const selIngestNode = INGEST.find((n) => n.key === selIngest)
  const selQueryNode = QUERY.find((n) => n.key === selQuery)

  return (
    <>
      <PageHeader title="RAG Pipeline Explorer" icon={GitBranch} description="How documents become searchable knowledge, and how a question becomes a grounded answer — with real execution data from your own queries." />
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Ingestion flow</CardTitle>
            <p className="text-xs text-muted-foreground">
              {lastDoc ? <>Timings from your most recently indexed document: <Link className="text-primary hover:underline" to={`/documents/${lastDoc.id}`}>{lastDoc.file_name}</Link> ({lastDoc.chunk_count} chunks)</> : 'Upload a document to see real ingestion timings.'}
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="overflow-x-auto pb-1"><Flow nodes={INGEST} selected={selIngest} onSelect={setSelIngest} status={ingestStatus} /></div>
            {selIngestNode && (
              <div className="rounded-lg border border-border bg-muted/30 p-4 text-sm">
                <div className="mb-1 flex items-center gap-2 font-medium"><selIngestNode.icon className="size-4 text-primary" /> {selIngestNode.label}</div>
                <p className="text-muted-foreground">{selIngestNode.info}</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Query flow</CardTitle>
            <p className="text-xs text-muted-foreground">Node timings come from the selected real execution below — never simulated.</p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="overflow-x-auto pb-1"><Flow nodes={QUERY} selected={selQuery} onSelect={setSelQuery} status={queryStatus} /></div>
            {selQueryNode && (
              <div className="rounded-lg border border-border bg-muted/30 p-4 text-sm">
                <div className="mb-1 flex items-center gap-2 font-medium"><selQueryNode.icon className="size-4 text-primary" /> {selQueryNode.label}</div>
                <p className="text-muted-foreground">{selQueryNode.info}</p>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
          <Card className="h-fit">
            <CardHeader><CardTitle>Recent executions</CardTitle></CardHeader>
            <CardContent className="space-y-1">
              {loading && <Skeleton className="h-40" />}
              {traces && !traces.items.length && <EmptyState icon={FileText} title="No executions yet" description="Ask a question in AI Chat or the Playground to record a real pipeline trace." className="py-8" />}
              {traces?.items.map((t) => (
                <button key={t.id} onClick={() => setTraceId(t.id)} className={cn('w-full rounded-lg px-3 py-2 text-left hover:bg-accent cursor-pointer', traceId === t.id && 'bg-accent')}>
                  <div className="truncate text-sm">{t.question || '(query text not stored)'}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Badge variant={t.status === 'success' ? 'success' : t.status === 'failed' ? 'danger' : 'warning'}>{t.status}</Badge>
                    {t.source} · {t.mode} · {ms(t.total_ms)} · {timeAgo(t.created_at)}
                  </div>
                </button>
              ))}
            </CardContent>
          </Card>
          <div className="min-w-0">
            {trace ? (
              <>
                <div className="mb-3 text-sm"><span className="text-muted-foreground">Execution trace for:</span> <span className="font-medium">{trace.question || '(not stored)'}</span></div>
                <TraceView stages={trace.trace} />
              </>
            ) : (
              traces?.items.length ? <Skeleton className="h-64" /> : null
            )}
          </div>
        </div>
      </div>
    </>
  )
}
