import { CheckCircle2, Cpu, Database, HardDrive, HeartPulse, RefreshCw, Server, XCircle } from 'lucide-react'
import { ErrorState, KeyValue, PageHeader } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Badge, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives'
import { useApi, useDocumentTitle } from '@/hooks'
import type { ModelInfo } from '@/types'

interface Health {
  status: string; uptime_seconds: number; environment: string; python: string
  mongodb: { ok: boolean; latency_ms: number | null; database: string; data_size_mb: number; storage_size_mb: number; collections: number }
  vector_store: { ok: boolean; mode: string; vectors: number }
  embedding_model: { name: string; loaded: boolean; load_seconds: number | null }
  reranker: { name: string; loaded: boolean }
  groq: { configured: boolean; models: ModelInfo[] }
  smtp_configured: boolean
  indexing_queue: { queued_in_memory: number; workers: number; running: number; queued: number }
  disk: { free_gb: number; total_gb: number }
  memory: { total_mb: number; available_mb: number; percent: number } | null
}

const Ok = ({ ok }: { ok: boolean }) => (ok ? <Badge variant="success"><CheckCircle2 className="size-3" /> OK</Badge> : <Badge variant="danger"><XCircle className="size-3" /> Down</Badge>)

export default function AdminHealth() {
  useDocumentTitle('System Health')
  const { data: h, loading, error, refetch } = useApi<Health>('/admin/health', undefined, { pollMs: 15000 })
  if (error) return <ErrorState message={error} onRetry={() => void refetch()} />
  const up = h ? `${Math.floor(h.uptime_seconds / 3600)}h ${Math.floor((h.uptime_seconds % 3600) / 60)}m` : ''
  return (
    <div className="space-y-6">
      <PageHeader title="System Health" icon={HeartPulse} description="Live status of every service the platform depends on." actions={<Button variant="outline" onClick={() => void refetch()}><RefreshCw /> Refresh</Button>} />
      {loading || !h ? <Skeleton className="h-96" /> : (
        <>
          <Card className="flex flex-wrap items-center gap-4 p-5">
            {h.status === 'ok' ? <CheckCircle2 className="size-8 text-success" /> : <XCircle className="size-8 text-warning" />}
            <div><div className="text-lg font-semibold">{h.status === 'ok' ? 'All systems operational' : 'Degraded'}</div><div className="text-sm text-muted-foreground">Environment {h.environment} · Python {h.python} · uptime {up}</div></div>
          </Card>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <Card><CardHeader className="flex-row items-center justify-between"><CardTitle className="flex items-center gap-2"><Database className="size-4" /> MongoDB</CardTitle><Ok ok={h.mongodb.ok} /></CardHeader>
              <CardContent className="divide-y divide-border/60"><KeyValue label="Database" value={h.mongodb.database} /><KeyValue label="Ping" value={`${h.mongodb.latency_ms ?? '—'} ms`} /><KeyValue label="Data size" value={`${h.mongodb.data_size_mb} MB`} /><KeyValue label="Storage" value={`${h.mongodb.storage_size_mb} MB`} /><KeyValue label="Collections" value={h.mongodb.collections} /></CardContent></Card>
            <Card><CardHeader className="flex-row items-center justify-between"><CardTitle className="flex items-center gap-2"><Server className="size-4" /> ChromaDB</CardTitle><Ok ok={h.vector_store.ok} /></CardHeader>
              <CardContent className="divide-y divide-border/60"><KeyValue label="Mode" value={h.vector_store.mode} /><KeyValue label="Vectors" value={h.vector_store.vectors.toLocaleString()} /></CardContent></Card>
            <Card><CardHeader className="flex-row items-center justify-between"><CardTitle className="flex items-center gap-2"><Cpu className="size-4" /> Local models</CardTitle><Badge variant="secondary">CPU</Badge></CardHeader>
              <CardContent className="divide-y divide-border/60"><KeyValue label="Embeddings" value={h.embedding_model.name.split('/').pop()} /><KeyValue label="Loaded" value={h.embedding_model.loaded ? `yes (${h.embedding_model.load_seconds?.toFixed(1)} s load)` : 'lazy — on first use'} /><KeyValue label="Reranker" value={h.reranker.loaded ? 'loaded' : 'lazy — on first use'} /></CardContent></Card>
            <Card><CardHeader className="flex-row items-center justify-between"><CardTitle>Groq API</CardTitle><Ok ok={h.groq.configured} /></CardHeader>
              <CardContent className="space-y-1.5">{h.groq.models.map((m) => <div key={m.id} className="flex justify-between text-sm"><span className="font-mono text-xs">{m.id}</span><Badge variant={m.available ? 'success' : 'secondary'}>{m.available ? (m.verified ? 'available' : 'unverified') : 'unavailable'}</Badge></div>)}</CardContent></Card>
            <Card><CardHeader><CardTitle>Indexing queue</CardTitle></CardHeader>
              <CardContent className="divide-y divide-border/60"><KeyValue label="Workers" value={h.indexing_queue.workers} /><KeyValue label="Running" value={h.indexing_queue.running} /><KeyValue label="Queued" value={h.indexing_queue.queued} /></CardContent></Card>
            <Card><CardHeader><CardTitle className="flex items-center gap-2"><HardDrive className="size-4" /> Host</CardTitle></CardHeader>
              <CardContent className="divide-y divide-border/60"><KeyValue label="Disk free" value={`${h.disk.free_gb} / ${h.disk.total_gb} GB`} />{h.memory && <KeyValue label="Memory available" value={`${h.memory.available_mb} / ${h.memory.total_mb} MB`} />}<KeyValue label="SMTP (password reset)" value={h.smtp_configured ? 'configured' : 'not configured'} /></CardContent></Card>
          </div>
        </>
      )}
    </div>
  )
}
