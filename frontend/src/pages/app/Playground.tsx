import { AlertTriangle, Beaker, FlaskRound, GitCompare, Loader2, Play, Plus, ShieldCheck, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { KBSelect, PageHeader, StatCard } from '@/components/common'
import { Markdown } from '@/components/markdown/Markdown'
import { Button } from '@/components/ui/button'
import { Select, confirmDialog } from '@/components/ui/overlays'
import { Badge, Card, CardContent, CardHeader, CardTitle, InfoTip, Label, Slider, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '@/components/ui/primitives'
import { SourceCard } from '@/features/chat/SourcesPanel'
import { TraceView } from '@/features/pipeline/TraceView'
import { useApi, useDocumentTitle } from '@/hooks'
import { api, getErrorMessage } from '@/services/api'
import type { ModelInfo, RAGResult, RagConfig, RetrievalMode } from '@/types'
import { ms, score } from '@/utils'
import { MODE_HELP } from './Search'

interface Experiment {
  id: string
  name: string
  chunk_size: number
  chunk_overlap: number
  status: 'queued' | 'building' | 'ready' | 'failed'
  chunk_count: number
  error?: string
}

interface CompareResult {
  question: string
  with_rag: RAGResult | { error: string }
  without_rag: { answer: string; model: string; label: string; timings_ms: { generation: number }; usage: RAGResult['usage'] } | { error: string }
}

function ResultSummary({ r }: { r: RAGResult }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <StatCard label="Retrieval latency" value={ms(r.timings_ms.retrieval)} icon={Beaker} />
      <StatCard label="Generation latency" value={r.llm_called ? ms(r.timings_ms.generation) : 'N/A'} icon={Beaker} hint={r.llm_called ? r.model ?? '' : 'LLM not called'} />
      <StatCard label="Chunks used" value={r.retrieval.chunk_count} icon={Beaker} hint={`avg cos ${score(r.retrieval.avg_similarity)}`} />
      <StatCard label="Tokens (Groq)" value={r.usage.total_tokens ?? 'N/A'} icon={Beaker} hint={r.usage.total_tokens ? `${r.usage.prompt_tokens} in / ${r.usage.completion_tokens} out` : `context ≈ ${r.context.tokens_estimate} tokens (estimate)`} />
    </div>
  )
}

export default function Playground() {
  useDocumentTitle('RAG Playground')
  const { data: cfg } = useApi<RagConfig>('/rag/config')
  const { data: modelsResp } = useApi<{ models: ModelInfo[]; default: string; groq_configured: boolean }>('/rag/models')
  const [kbId, setKbId] = useState<string | undefined>()
  const [question, setQuestion] = useState('')
  const [mode, setMode] = useState<RetrievalMode>('hybrid')
  const [topK, setTopK] = useState(5)
  const [threshold, setThreshold] = useState(0.25)
  const [rerank, setRerank] = useState(false)
  const [temperature, setTemperature] = useState(0.2)
  const [maxTokens, setMaxTokens] = useState(1024)
  const [model, setModel] = useState<string | undefined>()
  const [systemPrompt, setSystemPrompt] = useState('')
  const [indexId, setIndexId] = useState('default')
  const [running, setRunning] = useState<'run' | 'compare' | null>(null)
  const [result, setResult] = useState<RAGResult | null>(null)
  const [compare, setCompare] = useState<CompareResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [expSize, setExpSize] = useState(500)
  const [expOverlap, setExpOverlap] = useState(80)
  const { data: exps, refetch: refetchExps } = useApi<{ items: Experiment[] }>(kbId ? '/rag/experiments' : null, { knowledge_base_id: kbId })
  const building = exps?.items.some((e) => e.status === 'queued' || e.status === 'building')

  useEffect(() => {
    if (cfg) {
      setSystemPrompt(cfg.default_system_prompt)
      setTopK(cfg.defaults.top_k)
      setThreshold(cfg.defaults.threshold)
      setMaxTokens(cfg.defaults.max_output_tokens)
    }
  }, [cfg])
  useEffect(() => {
    if (!building) return
    const t = setInterval(() => void refetchExps(true), 2000)
    return () => clearInterval(t)
  }, [building, refetchExps])
  useEffect(() => setIndexId('default'), [kbId])

  const body = () => ({
    knowledge_base_id: kbId, question: question.trim(), mode, top_k: topK, threshold, rerank, temperature, max_tokens: maxTokens,
    model, system_prompt: systemPrompt.trim() !== cfg?.default_system_prompt ? systemPrompt : undefined,
    experiment_id: indexId !== 'default' ? indexId : undefined,
  })

  const run = async () => {
    if (!kbId || !question.trim()) return
    setRunning('run'); setError(null); setCompare(null)
    try {
      const { data } = await api.post<RAGResult>('/rag/query', body())
      setResult(data)
    } catch (e) {
      setError(getErrorMessage(e)); setResult(null)
    } finally { setRunning(null) }
  }
  const runCompare = async () => {
    if (!kbId || !question.trim()) return
    setRunning('compare'); setError(null); setResult(null)
    try {
      const { data } = await api.post<CompareResult>('/rag/compare', body())
      setCompare(data)
    } catch (e) {
      setError(getErrorMessage(e))
    } finally { setRunning(null) }
  }
  const createExperiment = async () => {
    if (!kbId) return
    try {
      await api.post('/rag/experiments', { knowledge_base_id: kbId, chunk_size: expSize, chunk_overlap: expOverlap })
      toast.success('Building experiment index — documents are re-chunked and re-embedded')
      void refetchExps()
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }

  const groqOff = modelsResp && !modelsResp.groq_configured

  return (
    <>
      <PageHeader title="RAG Playground" icon={SlidersHorizontal} description="Experiment with retrieval and generation settings and inspect every intermediate result." />
      {groqOff && <div className="mb-4 flex gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />Groq is not configured — generation is unavailable, but retrieval results are still shown when no context is found. Use Semantic Search for retrieval-only experiments.</div>}
      <div className="grid gap-6 xl:grid-cols-[20rem_1fr]">
        <div className="space-y-4">
          <Card className="space-y-4 p-5">
            <div className="text-sm font-semibold">Retrieval</div>
            <div className="space-y-1.5"><Label>Knowledge base</Label><KBSelect value={kbId} onChange={setKbId} /></div>
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1">Index <InfoTip content="Default index, or an experiment index built with different chunking settings." /></Label>
              <Select value={indexId} onValueChange={setIndexId} options={[{ value: 'default', label: `Default (${cfg?.defaults.chunk_size ?? 800}/${cfg?.defaults.chunk_overlap ?? 150})` }, ...(exps?.items ?? []).filter((e) => e.status === 'ready').map((e) => ({ value: e.id, label: `Experiment ${e.chunk_size}/${e.chunk_overlap}` }))]} />
            </div>
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1">Mode <InfoTip content={MODE_HELP[mode]} /></Label>
              <Select value={mode} onValueChange={(v) => setMode(v as RetrievalMode)} options={[{ value: 'hybrid', label: 'Hybrid (RRF)' }, { value: 'semantic', label: 'Semantic (cosine)' }, { value: 'keyword', label: 'Keyword (BM25)' }]} />
            </div>
            <SliderRow label="Top K" value={topK} min={1} max={20} step={1} onChange={setTopK} />
            <SliderRow label="Similarity threshold" value={threshold} min={0} max={0.9} step={0.05} onChange={setThreshold} fmt={(v) => v.toFixed(2)} />
            <div className="flex items-center justify-between"><Label htmlFor="pg-rr">Cross-encoder reranking</Label><Switch id="pg-rr" checked={rerank} onCheckedChange={setRerank} /></div>
          </Card>
          <Card className="space-y-4 p-5">
            <div className="text-sm font-semibold">Generation (Groq)</div>
            <div className="space-y-1.5">
              <Label>Model</Label>
              <Select value={model ?? modelsResp?.default} onValueChange={setModel} options={(modelsResp?.models ?? []).map((m) => ({ value: m.id, label: m.id, disabled: !m.available }))} disabled={!modelsResp?.models.length} />
            </div>
            <SliderRow label="Temperature" value={temperature} min={0} max={1.5} step={0.1} onChange={setTemperature} fmt={(v) => v.toFixed(1)} />
            <SliderRow label="Max output tokens" value={maxTokens} min={64} max={4096} step={64} onChange={setMaxTokens} />
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1">System prompt template <InfoTip content="Your instructions. Grounding & safety guardrails are always appended and cannot be removed." /></Label>
              <Textarea rows={6} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} maxLength={4000} className="text-xs" />
              <Button variant="link" size="sm" onClick={() => cfg && setSystemPrompt(cfg.default_system_prompt)}>Reset to default</Button>
            </div>
          </Card>
          <Card className="space-y-4 p-5">
            <div className="flex items-center gap-1 text-sm font-semibold">Indexing experiment <InfoTip content="Chunking settings cannot change existing vectors. An experiment re-chunks and re-embeds this knowledge base into a separate index you can query and compare." /></div>
            <SliderRow label="Chunk size (chars)" value={expSize} min={200} max={2000} step={50} onChange={(v) => { setExpSize(v); if (expOverlap >= v) setExpOverlap(Math.floor(v / 4)) }} />
            <SliderRow label="Chunk overlap (chars)" value={expOverlap} min={0} max={Math.min(500, expSize - 50)} step={10} onChange={setExpOverlap} />
            <Button variant="outline" className="w-full" disabled={!kbId} onClick={createExperiment}><Plus /> Build experiment index</Button>
            <ul className="space-y-1.5">
              {exps?.items.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs">
                  <span>{e.chunk_size}/{e.chunk_overlap} · {e.chunk_count} chunks</span>
                  <span className="flex items-center gap-1">
                    <Badge variant={e.status === 'ready' ? 'success' : e.status === 'failed' ? 'danger' : 'info'}>{e.status === 'building' || e.status === 'queued' ? <Loader2 className="size-3 animate-spin" /> : null}{e.status}</Badge>
                    <Button variant="ghost" size="icon-sm" aria-label="Delete experiment" onClick={async () => {
                      if (!(await confirmDialog({ title: 'Delete experiment index?', description: 'Its chunks and vectors will be removed. Your default index is not affected.', destructive: true }))) return
                      await api.delete(`/rag/experiments/${e.id}`); if (indexId === e.id) setIndexId('default'); void refetchExps()
                    }}><Trash2 /></Button>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card className="p-4">
            <Label htmlFor="pg-q">Question</Label>
            <Textarea id="pg-q" rows={3} className="mt-1.5" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask something your documents can answer…" maxLength={2000} />
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={run} loading={running === 'run'} disabled={!kbId || !question.trim() || !!running}><Play /> Run RAG</Button>
              <Button variant="outline" onClick={runCompare} loading={running === 'compare'} disabled={!kbId || !question.trim() || !!running}><GitCompare /> Compare with vs. without RAG</Button>
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">Comparison makes two Groq requests and only runs when you click it.</p>
          </Card>

          {error && <div role="alert" className="flex gap-2 rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />{error}</div>}

          {result && (
            <>
              <ResultSummary r={result} />
              <Tabs defaultValue="answer">
                <TabsList className="flex-wrap">
                  <TabsTrigger value="answer">Answer</TabsTrigger>
                  <TabsTrigger value="chunks">Retrieved chunks ({result.sources.length})</TabsTrigger>
                  <TabsTrigger value="context">Constructed context</TabsTrigger>
                  <TabsTrigger value="trace">Pipeline trace</TabsTrigger>
                </TabsList>
                <TabsContent value="answer" className="mt-4">
                  <Card className="space-y-3 p-5">
                    <div className="space-y-1 text-xs text-muted-foreground">
                      <div><span className="font-medium text-foreground">Original query:</span> {result.original_query}</div>
                      <div><span className="font-medium text-foreground">Search query:</span> {result.rewritten_query ?? result.original_query}{!result.rewritten_query && ' (not rewritten — playground queries are standalone)'}</div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {result.grounded ? <Badge variant="success"><ShieldCheck className="size-3" /> grounded</Badge> : <Badge variant="warning">not grounded</Badge>}
                      {!result.llm_called && <Badge variant="secondary">LLM not called — no relevant context</Badge>}
                      {result.cached && <Badge variant="info">cached response</Badge>}
                      {result.citations.invalid_removed.length > 0 && <Badge variant="danger">{result.citations.invalid_removed.length} invalid citation(s) removed</Badge>}
                      {result.citations.validity != null && <Badge variant="secondary">citation validity {(result.citations.validity * 100).toFixed(0)}%</Badge>}
                    </div>
                    <Markdown content={result.answer} />
                  </Card>
                </TabsContent>
                <TabsContent value="chunks" className="mt-4 grid gap-2 md:grid-cols-2">
                  {result.sources.length ? result.sources.map((s) => <SourceCard key={s.label} s={s} />) : <p className="text-sm text-muted-foreground">No chunks passed the threshold.</p>}
                </TabsContent>
                <TabsContent value="context" className="mt-4">
                  <Card className="p-4">
                    <div className="mb-2 text-xs text-muted-foreground">≈ {result.context.tokens_estimate} tokens (estimate) · budget {cfg?.defaults.max_context_tokens}</div>
                    <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-xs leading-relaxed">{result.context.text || '(empty)'}</pre>
                  </Card>
                </TabsContent>
                <TabsContent value="trace" className="mt-4"><TraceView stages={result.trace} /></TabsContent>
              </Tabs>
            </>
          )}

          {compare && (
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="size-4 text-success" /> With RAG (grounded)</CardTitle></CardHeader>
                <CardContent>
                  {'error' in compare.with_rag ? <p className="text-sm text-danger">{compare.with_rag.error}</p> : (
                    <>
                      <div className="mb-3 flex flex-wrap gap-1.5 text-xs">
                        <Badge variant="secondary">{compare.with_rag.retrieval.chunk_count} sources</Badge>
                        <Badge variant="secondary">{ms(compare.with_rag.timings_ms.total)}</Badge>
                        {compare.with_rag.model && <Badge variant="outline">{compare.with_rag.model}</Badge>}
                      </div>
                      <Markdown content={compare.with_rag.answer} />
                    </>
                  )}
                </CardContent>
              </Card>
              <Card className="border-warning/40">
                <CardHeader><CardTitle className="flex items-center gap-2"><FlaskRound className="size-4 text-warning" /> Without RAG (ungrounded)</CardTitle></CardHeader>
                <CardContent>
                  {'error' in compare.without_rag ? <p className="text-sm text-danger">{compare.without_rag.error}</p> : (
                    <>
                      <div className="mb-3 rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs">{compare.without_rag.label}</div>
                      <div className="mb-3 flex gap-1.5"><Badge variant="secondary">{ms(compare.without_rag.timings_ms.generation)}</Badge><Badge variant="outline">{compare.without_rag.model}</Badge></div>
                      <Markdown content={compare.without_rag.answer} />
                    </>
                  )}
                </CardContent>
              </Card>
            </div>
          )}
          {!result && !compare && !error && (
            <Card className="flex flex-col items-center p-10 text-center text-sm text-muted-foreground">
              <SlidersHorizontal className="mb-3 size-6 text-primary" />
              Configure retrieval on the left, ask a question, and inspect the retrieved chunks, constructed context, timings and the generated answer.
            </Card>
          )}
        </div>
      </div>
    </>
  )
}

function SliderRow({ label, value, min, max, step, onChange, fmt }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt?: (v: number) => string }) {
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-sm"><Label>{label}</Label><span className="tabular-nums text-muted-foreground">{fmt ? fmt(value) : value}</span></div>
      <Slider label={label} min={min} max={max} step={step} value={[value]} onValueChange={([v]) => onChange(v!)} />
    </div>
  )
}

