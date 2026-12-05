import { Download, FileUp, FlaskConical, Loader2, Play, Plus, Save, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { ChartCard, SimpleBarChart } from '@/components/charts'
import { EmptyState, KBSelect, PageHeader, StatCard } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, Select, confirmDialog } from '@/components/ui/overlays'
import { Badge, Card, CardContent, CardHeader, CardTitle, InfoTip, Input, Label, Progress, Skeleton, Slider, Switch, Textarea } from '@/components/ui/primitives'
import { useApi, useDocumentTitle } from '@/hooks'
import { api, downloadFile, getErrorMessage } from '@/services/api'
import type { DocumentItem, ModelInfo, Page, RetrievalMode } from '@/types'
import { cn, formatDateTime, ms, pct, score } from '@/utils'

interface Question { id?: string; question: string; expected_answer?: string | null; expected_document_ids: string[]; expected_chunk_ids: string[] }
interface Dataset { id: string; name: string; description: string; knowledge_base_id: string; knowledge_base_name?: string; questions: Question[]; question_count?: number; created_at: string }
interface Summary { questions: number; with_ground_truth: number; precision_at_k: number | null; recall_at_k: number | null; mrr: number | null; hit_rate_at_k: number | null; avg_retrieval_ms: number | null; avg_generation_ms: number | null; citation_validity: number | null; answer_similarity: number | null; context_relevance: number | null; llm_faithfulness: number | null; llm_answer_relevance: number | null; generation_errors: number }
interface Run { id: string; label: string; dataset_id: string; status: 'queued' | 'running' | 'completed' | 'failed'; progress: number; summary: Summary | null; error?: string; config: { mode: RetrievalMode; top_k: number; threshold: number | null; rerank: boolean; generate: boolean; llm_judge: boolean }; created_at: string; results?: Result[] }
interface Result { question: string; relevance_level: string | null; precision_at_k: number | null; recall_at_k: number | null; reciprocal_rank: number | null; hit_at_k: number | null; context_relevance: number | null; retrieval_ms: number; generation_ms: number | null; citation_validity: number | null; answer_similarity: number | null; llm_faithfulness: number | null; llm_answer_relevance: number | null; answer: string | null; generation_error: string | null; retrieved: { file_name: string; similarity: number | null }[] }

const METRICS: { key: keyof Summary; label: string }[] = [
  { key: 'precision_at_k', label: 'Precision@K' }, { key: 'recall_at_k', label: 'Recall@K' }, { key: 'mrr', label: 'MRR' }, { key: 'hit_rate_at_k', label: 'Hit Rate@K' },
  { key: 'context_relevance', label: 'Context relevance' }, { key: 'answer_similarity', label: 'Answer similarity' }, { key: 'citation_validity', label: 'Citation validity' },
]

function DatasetEditor({ open, onOpenChange, dataset, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; dataset: Dataset | null; onSaved: (d: Dataset) => void }) {
  const [kbId, setKbId] = useState<string | undefined>()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [questions, setQuestions] = useState<Question[]>([])
  const [saving, setSaving] = useState(false)
  const { data: docs } = useApi<Page<DocumentItem>>(kbId ? '/documents' : null, { knowledge_base_id: kbId, page_size: 100 })
  useEffect(() => {
    if (!open) return
    setKbId(dataset?.knowledge_base_id)
    setName(dataset?.name ?? '')
    setDescription(dataset?.description ?? '')
    setQuestions(dataset?.questions?.length ? dataset.questions : [{ question: '', expected_answer: '', expected_document_ids: [], expected_chunk_ids: [] }])
  }, [open, dataset])
  const update = (i: number, patch: Partial<Question>) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)))
  const save = async () => {
    const valid = questions.filter((q) => q.question.trim().length >= 3)
    if (!kbId || !name.trim() || !valid.length) return toast.error('Name, knowledge base and at least one question (3+ chars) are required')
    setSaving(true)
    try {
      const body = { name: name.trim(), description, questions: valid }
      const { data } = dataset ? await api.patch<Dataset>(`/evaluation/datasets/${dataset.id}`, body) : await api.post<Dataset>('/evaluation/datasets', { ...body, knowledge_base_id: kbId })
      toast.success('Dataset saved')
      onSaved(data)
      onOpenChange(false)
    } catch (e) {
      toast.error(getErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={dataset ? 'Edit evaluation dataset' : 'New evaluation dataset'} description="Questions with optional ground truth. Retrieval metrics are only computed for questions that have an expected document or chunk ids." className="max-w-3xl">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></div>
          <div className="space-y-1.5"><Label>Knowledge base</Label>{dataset ? <Input value={dataset.knowledge_base_name ?? ''} disabled /> : <KBSelect value={kbId} onChange={setKbId} />}</div>
        </div>
        <div className="space-y-1.5"><Label>Description</Label><Input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} /></div>
        <div className="max-h-[45vh] space-y-3 overflow-y-auto pr-1">
          {questions.map((q, i) => (
            <Card key={i} className="space-y-2 p-3">
              <div className="flex items-center justify-between"><span className="text-xs font-semibold">Question {i + 1}</span><Button variant="ghost" size="icon-sm" aria-label="Remove question" onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))}><Trash2 /></Button></div>
              <Textarea rows={2} value={q.question} onChange={(e) => update(i, { question: e.target.value })} placeholder="Question" aria-label={`Question ${i + 1}`} />
              <Textarea rows={2} value={q.expected_answer ?? ''} onChange={(e) => update(i, { expected_answer: e.target.value })} placeholder="Expected answer (optional — enables answer similarity)" aria-label="Expected answer" />
              <div className="grid gap-2 sm:grid-cols-2">
                <Select ariaLabel="Expected source document" value={q.expected_document_ids[0] ?? 'none'} onValueChange={(v) => update(i, { expected_document_ids: v === 'none' ? [] : [v] })} options={[{ value: 'none', label: 'Expected document (optional)' }, ...(docs?.items ?? []).map((d) => ({ value: d.id, label: d.file_name }))]} />
                <Input value={q.expected_chunk_ids.join('; ')} onChange={(e) => update(i, { expected_chunk_ids: e.target.value.split(/[;,]/).map((s) => s.trim()).filter(Boolean) })} placeholder="Expected chunk ids (optional; ; separated)" aria-label="Expected chunk ids" />
              </div>
            </Card>
          ))}
        </div>
        <Button variant="outline" size="sm" onClick={() => setQuestions((qs) => [...qs, { question: '', expected_answer: '', expected_document_ids: [], expected_chunk_ids: [] }])} disabled={questions.length >= 100}><Plus /> Add question</Button>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} loading={saving}><Save /> Save dataset</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ImportDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: (d: Dataset) => void }) {
  const [kbId, setKbId] = useState<string | undefined>()
  const [name, setName] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!kbId || !name.trim() || !file) return
    const fd = new FormData()
    fd.append('knowledge_base_id', kbId)
    fd.append('name', name.trim())
    fd.append('file', file)
    setBusy(true)
    try {
      const { data } = await api.post<Dataset>('/evaluation/datasets/import', fd)
      toast.success(`Imported ${data.questions.length} question(s)`)
      onDone(data)
      onOpenChange(false)
    } catch (e) {
      toast.error(getErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Import evaluation questions" description="CSV with columns: question, expected_answer, expected_document (file name), expected_chunk_ids (; separated). Or a JSON array of question objects.">
        <div className="space-y-3">
          <div className="space-y-1.5"><Label>Knowledge base</Label><KBSelect value={kbId} onChange={setKbId} /></div>
          <div className="space-y-1.5"><Label>Dataset name</Label><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></div>
          <div className="space-y-1.5"><Label htmlFor="imp-file">File (.csv or .json, max 1 MB)</Label><Input id="imp-file" type="file" accept=".csv,.json" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} loading={busy} disabled={!kbId || !name.trim() || !file}><FileUp /> Import</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RunDialog({ open, onOpenChange, dataset, onStarted }: { open: boolean; onOpenChange: (o: boolean) => void; dataset: Dataset; onStarted: (r: Run) => void }) {
  const { data: modelsResp } = useApi<{ models: ModelInfo[]; default: string; groq_configured: boolean }>(open ? '/rag/models' : null)
  const [mode, setMode] = useState<RetrievalMode>('hybrid')
  const [topK, setTopK] = useState(5)
  const [useTh, setUseTh] = useState(false)
  const [threshold, setThreshold] = useState(0.25)
  const [rerank, setRerank] = useState(false)
  const [generate, setGenerate] = useState(false)
  const [judge, setJudge] = useState(false)
  const [busy, setBusy] = useState(false)
  const groq = modelsResp?.groq_configured
  const start = async () => {
    setBusy(true)
    try {
      const { data } = await api.post<Run>('/evaluation/runs', { dataset_id: dataset.id, mode, top_k: topK, threshold: useTh ? threshold : null, rerank, generate: generate && groq, llm_judge: judge && generate && groq })
      toast.success('Evaluation started')
      onStarted(data)
      onOpenChange(false)
    } catch (e) {
      toast.error(getErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Run evaluation" description={`${dataset.questions.length} question(s) on “${dataset.name}”.`}>
        <div className="space-y-4">
          <div className="space-y-1.5"><Label>Retrieval mode</Label><Select value={mode} onValueChange={(v) => setMode(v as RetrievalMode)} options={[{ value: 'hybrid', label: 'Hybrid (RRF)' }, { value: 'semantic', label: 'Semantic' }, { value: 'keyword', label: 'Keyword (BM25)' }]} /></div>
          <div className="space-y-1.5"><div className="flex justify-between text-sm"><Label>Top K</Label><span className="text-muted-foreground">{topK}</span></div><Slider label="Top K" min={1} max={20} step={1} value={[topK]} onValueChange={([v]) => setTopK(v!)} /></div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between"><Label htmlFor="ev-th">Similarity threshold</Label><Switch id="ev-th" checked={useTh} onCheckedChange={setUseTh} /></div>
            {useTh && <div className="flex items-center gap-3"><Slider label="Threshold" min={0} max={0.9} step={0.05} value={[threshold]} onValueChange={([v]) => setThreshold(v!)} /><span className="w-10 text-sm text-muted-foreground">{threshold.toFixed(2)}</span></div>}
          </div>
          <div className="flex items-center justify-between"><Label htmlFor="ev-rr">Cross-encoder reranking</Label><Switch id="ev-rr" checked={rerank} onCheckedChange={setRerank} /></div>
          <div className="rounded-lg border border-border p-3">
            <div className="flex items-center justify-between"><Label htmlFor="ev-gen" className="flex items-center gap-1">Generate answers (Groq) <InfoTip content="Needed for citation validity and answer similarity. Limited to the first 25 questions with pauses between requests to respect free-tier limits." /></Label><Switch id="ev-gen" checked={generate} onCheckedChange={setGenerate} disabled={!groq} /></div>
            <div className="mt-3 flex items-center justify-between"><Label htmlFor="ev-j" className="flex items-center gap-1">LLM-judged faithfulness & relevance <InfoTip content="Estimated by an LLM (1–5, normalised). Clearly labelled as LLM-estimated, not deterministic." /></Label><Switch id="ev-j" checked={judge} onCheckedChange={setJudge} disabled={!groq || !generate} /></div>
            {!groq && <p className="mt-2 text-xs text-warning">Groq is not configured — only retrieval metrics are available.</p>}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={start} loading={busy}><Play /> Start</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RunDetail({ runId }: { runId: string }) {
  const [poll, setPoll] = useState<number | undefined>(1500)
  const { data: run } = useApi<Run>(`/evaluation/runs/${runId}`, undefined, { pollMs: poll })
  useEffect(() => setPoll(run && ['completed', 'failed'].includes(run.status) ? undefined : 1500), [run])
  if (!run) return <Skeleton className="h-64" />
  const s = run.summary
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold">{run.label}</div>
          <div className="text-xs text-muted-foreground">{formatDateTime(run.created_at)} · {run.config.mode} · k={run.config.top_k} · threshold {run.config.threshold ?? 'off'}{run.config.rerank ? ' · rerank' : ''}</div>
        </div>
        {run.status === 'completed' && <Button variant="outline" size="sm" onClick={() => void downloadFile(`/evaluation/runs/${run.id}/export`, `evaluation-${run.id}.csv`)}><Download /> Export CSV</Button>}
      </div>
      {(run.status === 'running' || run.status === 'queued') && <Card className="p-4"><div className="mb-2 flex justify-between text-sm"><span className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> Evaluating…</span><span>{run.progress}%</span></div><Progress value={run.progress} /></Card>}
      {run.status === 'failed' && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{run.error}</p>}
      {s && (
        <>
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Deterministic metrics <InfoTip content="Computed in Python from ground truth and local embeddings. Relevance level: chunk ids when provided, otherwise expected document." /></div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCard label="Precision@K" value={pct(s.precision_at_k)} icon={FlaskConical} hint={`${s.with_ground_truth}/${s.questions} with ground truth`} />
              <StatCard label="Recall@K" value={pct(s.recall_at_k)} icon={FlaskConical} />
              <StatCard label="MRR" value={score(s.mrr)} icon={FlaskConical} />
              <StatCard label="Hit Rate@K" value={pct(s.hit_rate_at_k)} icon={FlaskConical} />
              <StatCard label="Context relevance" value={score(s.context_relevance)} icon={FlaskConical} hint="Mean cosine(question, chunks)" />
              <StatCard label="Answer similarity" value={score(s.answer_similarity)} icon={FlaskConical} hint="Cosine(answer, expected)" />
              <StatCard label="Citation validity" value={pct(s.citation_validity)} icon={FlaskConical} />
              <StatCard label="Latency (ret. / gen.)" value={`${ms(s.avg_retrieval_ms)} / ${ms(s.avg_generation_ms)}`} icon={FlaskConical} />
            </div>
          </div>
          {run.config.llm_judge && (
            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-warning">LLM-estimated metrics (not deterministic)</div>
              <div className="grid grid-cols-2 gap-3">
                <StatCard label="Faithfulness (LLM-estimated)" value={pct(s.llm_faithfulness)} icon={FlaskConical} />
                <StatCard label="Answer relevance (LLM-estimated)" value={pct(s.llm_answer_relevance)} icon={FlaskConical} />
              </div>
            </div>
          )}
          {s.generation_errors > 0 && <p className="text-xs text-warning">{s.generation_errors} generation request(s) failed (e.g. rate limits) — those questions have retrieval metrics only.</p>}
        </>
      )}
      {run.results && run.results.length > 0 && (
        <Card className="overflow-hidden">
          <div className="relative overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                <tr>{['Question', 'Level', 'P@K', 'R@K', 'RR', 'Hit', 'Ctx rel.', 'Ret.', 'Gen.', 'Citations', 'Ans. sim.', 'Top source'].map((h) => <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody>
                {run.results.map((r, i) => (
                  <tr key={i} className="border-b border-border/60 last:border-0 align-top">
                    <td className="max-w-64 px-3 py-2"><div className="line-clamp-2">{r.question}</div>{r.generation_error && <div className="text-danger">{r.generation_error}</div>}</td>
                    <td className="px-3 py-2">{r.relevance_level ?? <span className="text-muted-foreground">no GT</span>}</td>
                    <td className="px-3 py-2 tabular-nums">{score(r.precision_at_k, 2)}</td>
                    <td className="px-3 py-2 tabular-nums">{score(r.recall_at_k, 2)}</td>
                    <td className="px-3 py-2 tabular-nums">{score(r.reciprocal_rank, 2)}</td>
                    <td className="px-3 py-2">{r.hit_at_k == null ? 'N/A' : r.hit_at_k ? '✓' : '✗'}</td>
                    <td className="px-3 py-2 tabular-nums">{score(r.context_relevance, 2)}</td>
                    <td className="px-3 py-2 tabular-nums">{ms(r.retrieval_ms)}</td>
                    <td className="px-3 py-2 tabular-nums">{ms(r.generation_ms)}</td>
                    <td className="px-3 py-2 tabular-nums">{pct(r.citation_validity)}</td>
                    <td className="px-3 py-2 tabular-nums">{score(r.answer_similarity, 2)}</td>
                    <td className="max-w-40 truncate px-3 py-2">{r.retrieved[0]?.file_name ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}

export default function Evaluation() {
  useDocumentTitle('RAG Evaluation')
  const [params, setParams] = useSearchParams()
  const { data: datasets, loading, refetch } = useApi<{ items: Dataset[] }>('/evaluation/datasets')
  const [dsId, setDsId] = useState<string | null>(null)
  const { data: dataset, refetch: refetchDs } = useApi<Dataset>(dsId ? `/evaluation/datasets/${dsId}` : null)
  const [runPoll, setRunPoll] = useState<number | undefined>()
  const { data: runs, refetch: refetchRuns } = useApi<Page<Run>>(dsId ? '/evaluation/runs' : null, { dataset_id: dsId, page_size: 50 }, { pollMs: runPoll })
  const [runId, setRunId] = useState<string | null>(params.get('run'))
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<Dataset | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [runOpen, setRunOpen] = useState(false)
  const [metric, setMetric] = useState<keyof Summary>('mrr')

  useEffect(() => {
    if (!dsId && datasets?.items[0]) setDsId(datasets.items[0].id)
  }, [datasets, dsId])
  useEffect(() => {
    if (runId && !dsId) api.get<Run>(`/evaluation/runs/${runId}`).then((r) => setDsId(r.data.dataset_id)).catch(() => undefined)
  }, [runId, dsId])
  useEffect(() => setRunPoll(runs?.items.some((r) => r.status === 'running' || r.status === 'queued') ? 2000 : undefined), [runs])

  const completed = (runs?.items ?? []).filter((r) => r.status === 'completed' && r.summary)
  const chartData = completed.slice(0, 8).reverse().map((r) => ({ label: r.label, value: r.summary?.[metric] as number | null }))

  return (
    <>
      <PageHeader title="RAG Evaluation" icon={FlaskConical} description="Measure retrieval and answer quality on your own question sets, and compare configurations objectively."
        actions={<>
          <Button variant="outline" onClick={() => setImportOpen(true)}><FileUp /> Import</Button>
          <Button onClick={() => { setEditing(null); setEditorOpen(true) }}><Plus /> New dataset</Button>
        </>} />
      {loading && <Skeleton className="h-64" />}
      {datasets && !datasets.items.length && (
        <EmptyState icon={FlaskConical} title="No evaluation datasets" description="Create questions with expected source documents to measure Precision@K, Recall@K, MRR and Hit Rate." action={<Button onClick={() => setEditorOpen(true)}><Plus /> Create dataset</Button>} />
      )}
      {datasets && datasets.items.length > 0 && (
        <div className="grid gap-6 lg:grid-cols-[17rem_1fr]">
          <Card className="h-fit p-2">
            {datasets.items.map((d) => (
              <button key={d.id} onClick={() => { setDsId(d.id); setRunId(null); setParams({}) }} className={cn('w-full rounded-lg px-3 py-2.5 text-left hover:bg-accent cursor-pointer', dsId === d.id && 'bg-accent')}>
                <div className="truncate text-sm font-medium">{d.name}</div>
                <div className="text-[11px] text-muted-foreground">{d.question_count} questions · {d.knowledge_base_name ?? 'deleted KB'}</div>
              </button>
            ))}
          </Card>
          {dataset && (
            <div className="min-w-0 space-y-4">
              <Card>
                <CardHeader className="flex-row flex-wrap items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">{dataset.name}</CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">{dataset.description || 'No description'} · {dataset.questions.length} questions · {dataset.questions.filter((q) => q.expected_document_ids.length || q.expected_chunk_ids.length).length} with ground truth</p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => { setEditing(dataset); setEditorOpen(true) }}>Edit questions</Button>
                    <Button size="sm" variant="outline" className="text-danger" onClick={async () => {
                      if (!(await confirmDialog({ title: 'Delete dataset?', description: 'All its runs and results will be deleted too.', destructive: true }))) return
                      await api.delete(`/evaluation/datasets/${dataset.id}`); setDsId(null); void refetch()
                    }}><Trash2 /></Button>
                    <Button size="sm" onClick={() => setRunOpen(true)}><Play /> Run evaluation</Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="text-xs font-semibold text-muted-foreground">Runs</div>
                  {!runs?.items.length && <p className="py-4 text-sm text-muted-foreground">No runs yet.</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {runs?.items.map((r) => (
                      <button key={r.id} onClick={() => setRunId(r.id)} className={cn('rounded-lg border px-3 py-2 text-left text-xs hover:bg-accent cursor-pointer', runId === r.id ? 'border-primary' : 'border-border')}>
                        <div className="font-medium">{r.label}</div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-muted-foreground">
                          <Badge variant={r.status === 'completed' ? 'success' : r.status === 'failed' ? 'danger' : 'info'}>{r.status}</Badge>
                          {r.summary && <>MRR {score(r.summary.mrr, 2)}</>}
                        </div>
                      </button>
                    ))}
                  </div>
                </CardContent>
              </Card>

              {completed.length > 1 && (
                <ChartCard title="Compare configurations" description="One metric across completed runs" action={<Select ariaLabel="Metric" className="h-8 w-44" value={metric} onValueChange={(v) => setMetric(v as keyof Summary)} options={METRICS.map((m) => ({ value: m.key, label: m.label }))} />}
                  empty={chartData.every((d) => d.value == null)} emptyText="This metric was not computed for these runs (missing ground truth or generation).">
                  <SimpleBarChart data={chartData} xKey="label" yKey="value" label={METRICS.find((m) => m.key === metric)?.label ?? ''} format={(v) => v.toFixed(2)} />
                </ChartCard>
              )}
              {runId && <RunDetail key={runId} runId={runId} />}
            </div>
          )}
        </div>
      )}
      <DatasetEditor open={editorOpen} onOpenChange={setEditorOpen} dataset={editing} onSaved={(d) => { void refetch(); setDsId(d.id); void refetchDs() }} />
      <ImportDialog open={importOpen} onOpenChange={setImportOpen} onDone={(d) => { void refetch(); setDsId(d.id) }} />
      {dataset && <RunDialog open={runOpen} onOpenChange={setRunOpen} dataset={dataset} onStarted={(r) => { setRunId(r.id); void refetchRuns() }} />}
    </>
  )
}
