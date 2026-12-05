import { Activity, AlertTriangle, BarChart3, Coins, Download, Gauge, ThumbsUp, Timer } from 'lucide-react'
import { useMemo, useState } from 'react'
import { ChartCard, SimpleBarChart, TimeLineChart } from '@/components/charts'
import { ErrorState, KBSelect, PageHeader, StatCard } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/overlays'
import { Input, Label, Skeleton } from '@/components/ui/primitives'
import { useApi, useDocumentTitle } from '@/hooks'
import { downloadFile } from '@/services/api'
import type { ModelInfo } from '@/types'
import { ms, na, score } from '@/utils'

interface AnalyticsData {
  summary: { total_queries: number; failed_queries: number; no_context_queries: number; avg_retrieval_ms: number | null; avg_generation_ms: number | null; avg_similarity: number | null; tokens: { prompt: number; completion: number; total: number } | null }
  daily_queries: { date: string; count: number }[]
  weekly_queries: { week: string; count: number }[]
  document_uploads: { date: string; count: number }[]
  latency_trend: { date: string; retrieval_ms: number | null; generation_ms: number | null; avg_similarity: number | null }[]
  retrieval_modes: { mode: string; count: number }[]
  model_usage: { model: string; count: number; tokens: number }[]
  query_sources: { source: string; count: number }[]
  knowledge_base_usage: { id: string; name: string; count: number }[]
  top_documents: { id: string; name: string; count: number }[]
  feedback: Record<string, number>
  indexing: Record<string, number>
  failures: { code: string; count: number }[]
}

const iso = (d: Date) => d.toISOString().slice(0, 10)

export default function Analytics() {
  useDocumentTitle('Analytics')
  const today = new Date()
  const [preset, setPreset] = useState('30')
  const [start, setStart] = useState(iso(new Date(Date.now() - 29 * 86400000)))
  const [end, setEnd] = useState(iso(today))
  const [kb, setKb] = useState('all')
  const [model, setModel] = useState('all')
  const { data: models } = useApi<{ models: ModelInfo[] }>('/rag/models')
  const params = useMemo(() => ({ start, end, knowledge_base_id: kb !== 'all' ? kb : undefined, model: model !== 'all' ? model : undefined }), [start, end, kb, model])
  const { data, loading, error, refetch } = useApi<AnalyticsData>('/analytics', params)

  const applyPreset = (p: string) => {
    setPreset(p)
    if (p !== 'custom') {
      setStart(iso(new Date(Date.now() - (Number(p) - 1) * 86400000)))
      setEnd(iso(new Date()))
    }
  }
  const s = data?.summary
  const noQueries = !!data && s!.total_queries === 0

  return (
    <>
      <PageHeader title="Analytics" icon={BarChart3} description="Usage and quality metrics computed from your real activity — nothing is simulated." actions={<Button variant="outline" onClick={() => void downloadFile('/analytics/export', 'contextiq-analytics.csv', { params })}><Download /> Export CSV</Button>} />
      <div className="mb-6 flex flex-col flex-wrap gap-3 rounded-xl border border-border bg-card p-4 md:flex-row md:items-end">
        <div className="space-y-1.5"><Label>Range</Label><Select className="w-36" value={preset} onValueChange={applyPreset} options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: 'custom', label: 'Custom' }]} /></div>
        <div className="space-y-1.5"><Label htmlFor="a-start">From</Label><Input id="a-start" type="date" value={start} max={end} onChange={(e) => { setStart(e.target.value); setPreset('custom') }} className="w-40" /></div>
        <div className="space-y-1.5"><Label htmlFor="a-end">To</Label><Input id="a-end" type="date" value={end} min={start} max={iso(today)} onChange={(e) => { setEnd(e.target.value); setPreset('custom') }} className="w-40" /></div>
        <div className="space-y-1.5"><Label>Knowledge base</Label><KBSelect allowAll value={kb} onChange={setKb} className="w-52" /></div>
        <div className="space-y-1.5"><Label>Model</Label><Select className="w-52" value={model} onValueChange={setModel} options={[{ value: 'all', label: 'All models' }, ...(models?.models ?? []).map((m) => ({ value: m.id, label: m.id }))]} /></div>
      </div>
      {error && <ErrorState message={error} onRetry={() => void refetch()} />}
      {loading && !data && <div className="grid gap-4 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-72" />)}</div>}
      {data && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatCard label="Queries" value={na(s!.total_queries)} icon={Activity} />
            <StatCard label="Failed queries" value={na(s!.failed_queries)} icon={AlertTriangle} hint={`${s!.no_context_queries} with no relevant context`} />
            <StatCard label="Avg retrieval" value={ms(s!.avg_retrieval_ms)} icon={Timer} />
            <StatCard label="Avg generation" value={ms(s!.avg_generation_ms)} icon={Timer} />
            <StatCard label="Avg similarity" value={score(s!.avg_similarity)} icon={Gauge} hint="Mean cosine of retrieved chunks" />
            <StatCard label="Tokens (Groq)" value={s!.tokens ? s!.tokens.total.toLocaleString() : 'N/A'} icon={Coins} hint={s!.tokens ? `${s!.tokens.prompt.toLocaleString()} in · ${s!.tokens.completion.toLocaleString()} out` : 'No token usage reported'} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <ChartCard title="Daily query volume" empty={noQueries} emptyText="No queries in this range.">
              <TimeLineChart data={data.daily_queries} xKey="date" series={[{ key: 'count', label: 'Queries' }]} />
            </ChartCard>
            <ChartCard title="Weekly query volume" empty={!data.weekly_queries.length} emptyText="No queries in this range.">
              <SimpleBarChart data={data.weekly_queries} xKey="week" yKey="count" label="Queries" />
            </ChartCard>
            <ChartCard title="Latency trend" description="Daily average, milliseconds" empty={!data.latency_trend.length} emptyText="No timed queries in this range.">
              <TimeLineChart data={data.latency_trend} xKey="date" series={[{ key: 'retrieval_ms', label: 'Retrieval' }, { key: 'generation_ms', label: 'Generation' }]} format={(v) => `${Math.round(v)}`} />
            </ChartCard>
            <ChartCard title="Average retrieval similarity" description="Daily mean cosine similarity — not answer accuracy" empty={!data.latency_trend.some((d) => d.avg_similarity != null)}>
              <TimeLineChart data={data.latency_trend} xKey="date" series={[{ key: 'avg_similarity', label: 'Avg cosine' }]} format={(v) => v.toFixed(2)} yDomain={[0, 1]} />
            </ChartCard>
            <ChartCard title="Documents uploaded" empty={!data.document_uploads.some((d) => d.count)} emptyText="No uploads in this range.">
              <SimpleBarChart data={data.document_uploads} xKey="date" yKey="count" label="Uploads" />
            </ChartCard>
            <ChartCard title="Retrieval mode distribution" empty={!data.retrieval_modes.length}>
              <SimpleBarChart horizontal data={data.retrieval_modes} xKey="mode" yKey="count" label="Queries" />
            </ChartCard>
            <ChartCard title="LLM model usage" empty={!data.model_usage.length} emptyText="No LLM generations in this range.">
              <SimpleBarChart horizontal data={data.model_usage} xKey="model" yKey="count" label="Generations" />
            </ChartCard>
            <ChartCard title="Knowledge base usage" empty={!data.knowledge_base_usage.length}>
              <SimpleBarChart horizontal data={data.knowledge_base_usage} xKey="name" yKey="count" label="Queries" />
            </ChartCard>
            <ChartCard title="Most frequently retrieved documents" empty={!data.top_documents.length}>
              <SimpleBarChart horizontal data={data.top_documents} xKey="name" yKey="count" label="Times retrieved" />
            </ChartCard>
            <ChartCard title="Query sources" description="Where queries came from" empty={!data.query_sources.length}>
              <SimpleBarChart horizontal data={data.query_sources} xKey="source" yKey="count" label="Queries" />
            </ChartCard>
            <ChartCard title="User feedback" description={<span className="inline-flex items-center gap-1"><ThumbsUp className="size-3" /> ratings on answers</span>} empty={!Object.keys(data.feedback).length} emptyText="No feedback yet.">
              <SimpleBarChart data={[{ r: 'Helpful', count: data.feedback.up ?? 0 }, { r: 'Not helpful', count: data.feedback.down ?? 0 }]} xKey="r" yKey="count" label="Ratings" />
            </ChartCard>
            <ChartCard title="Indexing jobs" description="Outcome of document indexing jobs" empty={!Object.keys(data.indexing).length}>
              <SimpleBarChart horizontal data={Object.entries(data.indexing).map(([status, count]) => ({ status, count }))} xKey="status" yKey="count" label="Jobs" />
            </ChartCard>
            <ChartCard title="Failed queries by reason" empty={!data.failures.length} emptyText="No failed queries in this range.">
              <SimpleBarChart horizontal data={data.failures} xKey="code" yKey="count" label="Failures" color="var(--series-8)" />
            </ChartCard>
          </div>
        </div>
      )}
    </>
  )
}
