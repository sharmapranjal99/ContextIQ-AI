import { ExternalLink, FileText, Search as SearchIcon, Timer } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { EmptyState, Highlight, KBSelect, PageHeader } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/overlays'
import { Badge, Card, InfoTip, Input, Label, Skeleton, Slider, Switch, Tabs, TabsList, TabsTrigger } from '@/components/ui/primitives'
import { useApi, useDocumentTitle } from '@/hooks'
import { api, getErrorMessage } from '@/services/api'
import type { DocumentItem, Page, RetrievalMode, RetrievedChunk } from '@/types'
import { ms, score } from '@/utils'

interface SearchResponse {
  query: string
  mode: RetrievalMode
  results: RetrievedChunk[]
  timings_ms: Record<string, number>
  latency_ms: number
  candidates_considered: number
  filtered_by_threshold: number
  threshold_applied: boolean
}

export const MODE_HELP: Record<RetrievalMode, string> = {
  semantic: 'Semantic: embeds your query with all-MiniLM-L6-v2 and ranks chunks by cosine similarity (meaning, not exact words).',
  keyword: 'Keyword: BM25 ranks chunks by term frequency and rarity of your exact words. Great for names, codes and acronyms.',
  hybrid: 'Hybrid: runs both and merges the rankings with Reciprocal Rank Fusion — score = Σ 1/(60 + rank).',
}

export default function SearchPage() {
  useDocumentTitle('Semantic Search')
  const [params] = useSearchParams()
  const [kbId, setKbId] = useState<string | undefined>(params.get('kb') ?? undefined)
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<RetrievalMode>('hybrid')
  const [topK, setTopK] = useState(5)
  const [threshold, setThreshold] = useState(0.2)
  const [useThreshold, setUseThreshold] = useState(true)
  const [docId, setDocId] = useState('all')
  const [rerank, setRerank] = useState(false)
  const [loading, setLoading] = useState(false)
  const [res, setRes] = useState<SearchResponse | null>(null)
  const { data: docs } = useApi<Page<DocumentItem>>(kbId ? '/documents' : null, { knowledge_base_id: kbId, status: 'indexed', page_size: 100 })

  const run = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!kbId || !query.trim()) return
    setLoading(true)
    try {
      const { data } = await api.post<SearchResponse>('/rag/search', {
        knowledge_base_id: kbId, query: query.trim(), mode, top_k: topK, threshold: useThreshold ? threshold : null, rerank,
        document_ids: docId !== 'all' ? [docId] : undefined,
      })
      setRes(data)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }
  const terms = res ? res.query.split(/\s+/) : []

  return (
    <>
      <PageHeader title="Semantic Search" icon={SearchIcon} description="Retrieve passages directly — no LLM involved. Runs entirely on this server, even when Groq is unavailable." />
      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        <Card className="h-fit space-y-5 p-5">
          <div className="space-y-1.5"><Label>Knowledge base</Label><KBSelect value={kbId} onChange={(v) => { setKbId(v); setDocId('all') }} /></div>
          <div className="space-y-1.5">
            <Label>Document filter</Label>
            <Select value={docId} onValueChange={setDocId} options={[{ value: 'all', label: 'All documents' }, ...(docs?.items ?? []).map((d) => ({ value: d.id, label: d.file_name }))]} />
          </div>
          <div className="space-y-2">
            <Label className="flex items-center gap-1">Retrieval mode <InfoTip content={MODE_HELP[mode]} /></Label>
            <Tabs value={mode} onValueChange={(v) => setMode(v as RetrievalMode)}>
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="semantic">Semantic</TabsTrigger>
                <TabsTrigger value="keyword">Keyword</TabsTrigger>
                <TabsTrigger value="hybrid">Hybrid</TabsTrigger>
              </TabsList>
            </Tabs>
            <p className="text-xs text-muted-foreground">{MODE_HELP[mode]}</p>
          </div>
          <div className="space-y-1.5">
            <div className="flex justify-between text-sm"><Label>Top K</Label><span className="tabular-nums text-muted-foreground">{topK}</span></div>
            <Slider label="Top K" min={1} max={20} step={1} value={[topK]} onValueChange={([v]) => setTopK(v!)} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-sm">
              <Label htmlFor="th" className="flex items-center gap-1">Min. cosine similarity <InfoTip content="Passages below this cosine similarity are dropped. Not applied in keyword mode (BM25 requires at least one matching term instead)." /></Label>
              <Switch id="th" checked={useThreshold} onCheckedChange={setUseThreshold} />
            </div>
            <div className="flex items-center gap-3">
              <Slider label="Minimum similarity" disabled={!useThreshold} min={0} max={0.9} step={0.05} value={[threshold]} onValueChange={([v]) => setThreshold(v!)} />
              <span className="w-10 text-right text-sm tabular-nums text-muted-foreground">{threshold.toFixed(2)}</span>
            </div>
          </div>
          <div className="flex items-center justify-between"><Label htmlFor="rr" className="flex items-center gap-1">Rerank <InfoTip content="Local cross-encoder re-scoring of candidates (slower, more precise)." /></Label><Switch id="rr" checked={rerank} onCheckedChange={setRerank} /></div>
        </Card>

        <div className="min-w-0 space-y-4">
          <form onSubmit={run} className="flex gap-2">
            <div className="relative flex-1">
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your documents by meaning…" className="h-11 pl-9 text-base" aria-label="Search query" maxLength={1000} />
            </div>
            <Button type="submit" size="lg" loading={loading} disabled={!kbId || !query.trim()}>Search</Button>
          </form>

          {res && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><Timer className="size-3.5" /> {ms(res.latency_ms)} total</span>
              {Object.entries(res.timings_ms).filter(([k]) => k !== 'retrieval_total_ms').map(([k, v]) => <span key={k}>{k.replace('_ms', '').replace(/_/g, ' ')}: {ms(v)}</span>)}
              <span>{res.candidates_considered} candidates</span>
              {res.threshold_applied && <span>{res.filtered_by_threshold} below threshold</span>}
            </div>
          )}

          {loading && <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-32" />)}</div>}
          {!loading && !res && <EmptyState icon={SearchIcon} title="Search your knowledge base" description="Try a natural-language question. Compare the three modes to see how semantic and keyword retrieval differ." />}
          {!loading && res && !res.results.length && <EmptyState icon={SearchIcon} title="No results" description="No passage met the criteria. Lower the similarity threshold or try different wording." />}
          {!loading && res?.results.map((r) => (
            <Card key={r.chunk_id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-sm">
                  <span className="flex size-6 items-center justify-center rounded-md bg-primary/15 text-xs font-semibold text-primary">{r.rank}</span>
                  <FileText className="size-4 text-muted-foreground" />
                  <span className="font-medium">{r.file_name}</span>
                  <span className="text-xs text-muted-foreground">{r.page_number ? `p. ${r.page_number} · ` : ''}chunk #{r.chunk_index}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {r.similarity != null && <ScoreBadge label="Cosine" value={score(r.similarity)} tip="Cosine similarity between query and chunk embeddings (−1…1). Measures closeness in meaning; not a probability of correctness." />}
                  {r.bm25_score != null && <ScoreBadge label="BM25" value={score(r.bm25_score, 2)} tip="BM25 keyword score. Unbounded; only comparable within this query." />}
                  {r.rrf_score != null && <ScoreBadge label="RRF" value={score(r.rrf_score, 4)} tip={`Reciprocal Rank Fusion score. Semantic rank: ${r.semantic_rank ?? '—'}, keyword rank: ${r.keyword_rank ?? '—'}.`} />}
                  {r.rerank_score != null && <ScoreBadge label="Rerank" value={score(r.rerank_score, 2)} tip="Cross-encoder relevance logit (higher = more relevant)." />}
                </div>
              </div>
              {r.similarity != null && (
                <div className="mt-3 h-1 rounded-full bg-muted" aria-hidden><div className="h-1 rounded-full bg-primary" style={{ width: `${Math.max(0, r.similarity) * 100}%` }} /></div>
              )}
              <p className="mt-3 line-clamp-6 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground"><Highlight text={r.text} terms={terms} /></p>
              <div className="mt-2 text-right"><Link to={`/documents/${r.document_id}`} className="inline-flex items-center gap-1 text-xs text-primary hover:underline">Open document <ExternalLink className="size-3" /></Link></div>
            </Card>
          ))}
        </div>
      </div>
    </>
  )
}

function ScoreBadge({ label, value, tip }: { label: string; value: string; tip: string }) {
  return (
    <Badge variant="secondary" className="gap-1.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-semibold tabular-nums text-foreground">{value}</span>
      <InfoTip content={tip} label={`About ${label}`} />
    </Badge>
  )
}
