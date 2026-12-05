import {
  Activity, ArrowRight, Boxes, CheckCircle2, Coins, Cpu, Database, FileText, Gauge, MessageSquare, Plus, Search,
  SlidersHorizontal, Sparkles, Timer, Upload, XCircle,
} from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChartCard, SimpleBarChart, TimeLineChart } from '@/components/charts'
import { DocStatusBadge, EmptyState, ErrorState, KBStatusBadge, StatCard } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Badge, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives'
import { KBFormDialog } from '@/features/kb/KBFormDialog'
import { UploadDialog } from '@/features/documents/UploadDialog'
import { useApi, useDocumentTitle } from '@/hooks'
import { useAuth } from '@/store/auth'
import type { Conversation, DocumentItem, KnowledgeBase, Notification } from '@/types'
import { FILE_TYPE_LABEL, formatBytes, ms, na, score, timeAgo } from '@/utils'

interface DashboardData {
  stats: { documents: number; knowledge_bases: number; chunks: number; conversations: number; queries: number; avg_retrieval_ms: number | null; avg_similarity: number | null; tokens_used: number | null }
  query_activity: { date: string; count: number }[]
  format_distribution: { type: string; count: number }[]
  status_distribution: Record<string, number>
  recent_conversations: Conversation[]
  recent_documents: DocumentItem[]
  knowledge_bases: KnowledgeBase[]
  recent_activity: Notification[]
  system: { groq_configured: boolean; embedding_model: string; embedding_model_loaded: boolean; vector_store: string; vector_store_ok: boolean }
}

function greeting() {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

export default function Dashboard() {
  useDocumentTitle('Overview')
  const user = useAuth((s) => s.user)
  const navigate = useNavigate()
  const { data, loading, error, refetch } = useApi<DashboardData>('/dashboard', undefined, { pollMs: 30000 })
  const [kbOpen, setKbOpen] = useState(false)
  const [uploadOpen, setUploadOpen] = useState(false)
  const s = data?.stats
  const isNew = !!data && s!.knowledge_bases === 0

  if (error) return <ErrorState message={error} onRetry={() => void refetch()} />

  const quick = [
    { label: 'Upload Document', icon: Upload, onClick: () => setUploadOpen(true), disabled: !s?.knowledge_bases },
    { label: 'Create Knowledge Base', icon: Plus, onClick: () => setKbOpen(true) },
    { label: 'Start New Chat', icon: MessageSquare, onClick: () => navigate('/chat') },
    { label: 'Semantic Search', icon: Search, onClick: () => navigate('/search') },
    { label: 'RAG Playground', icon: SlidersHorizontal, onClick: () => navigate('/playground') },
  ]

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-gradient-to-br from-primary/10 via-card to-card p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            {greeting()}, {user?.full_name.split(' ')[0]}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isNew ? 'Create your first knowledge base and upload documents to start getting grounded answers.' : 'Here is what is happening across your knowledge bases.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {quick.map((q) => (
            <Button key={q.label} variant={q.label === 'Create Knowledge Base' && isNew ? 'default' : 'outline'} size="sm" onClick={q.onClick} disabled={q.disabled}>
              <q.icon /> {q.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard loading={loading} label="Documents" value={na(s?.documents)} icon={FileText} />
        <StatCard loading={loading} label="Knowledge bases" value={na(s?.knowledge_bases)} icon={Database} />
        <StatCard loading={loading} label="Indexed chunks" value={na(s?.chunks)} icon={Boxes} />
        <StatCard loading={loading} label="Conversations" value={na(s?.conversations)} icon={MessageSquare} />
        <StatCard loading={loading} label="Total queries" value={na(s?.queries)} icon={Activity} />
        <StatCard loading={loading} label="Avg retrieval latency" value={ms(s?.avg_retrieval_ms)} icon={Timer} hint="Embedding + search time" />
        <StatCard loading={loading} label="Avg retrieval similarity" value={score(s?.avg_similarity)} icon={Gauge} hint="Cosine similarity — not answer confidence" />
        <StatCard loading={loading} label="Tokens used" value={na(s?.tokens_used)} icon={Coins} hint="Reported by Groq" />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <ChartCard title="Query activity" description="Queries per day, last 14 days" empty={!loading && !data?.query_activity.some((d) => d.count)} emptyText="No queries yet — ask your first question in AI Chat.">
            {data && <TimeLineChart data={data.query_activity} xKey="date" series={[{ key: 'count', label: 'Queries' }]} />}
          </ChartCard>
        </div>
        <ChartCard title="Document formats" description="Uploaded documents by type" empty={!loading && !data?.format_distribution.length} emptyText="No documents uploaded yet.">
          {data && <SimpleBarChart horizontal data={data.format_distribution.map((f) => ({ ...f, label: FILE_TYPE_LABEL[f.type] ?? f.type }))} xKey="label" yKey="count" label="Documents" />}
        </ChartCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Knowledge bases</CardTitle>
            <Link to="/knowledge-bases" className="text-xs text-primary hover:underline">View all</Link>
          </CardHeader>
          <CardContent className="space-y-2">
            {loading && <Skeleton className="h-24" />}
            {data && !data.knowledge_bases.length && (
              <EmptyState icon={Database} title="No knowledge bases" description="Group related documents into a knowledge base." action={<Button size="sm" onClick={() => setKbOpen(true)}><Plus /> Create</Button>} className="py-8" />
            )}
            {data?.knowledge_bases.map((kb) => (
              <Link key={kb.id} to={`/knowledge-bases/${kb.id}`} className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 hover:bg-accent">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{kb.name}</div>
                  <div className="text-xs text-muted-foreground">{kb.document_count} docs · {kb.chunk_count} chunks</div>
                </div>
                <KBStatusBadge status={kb.indexing_status} />
              </Link>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Recent uploads</CardTitle>
            <Link to="/documents" className="text-xs text-primary hover:underline">View all</Link>
          </CardHeader>
          <CardContent className="space-y-2">
            {loading && <Skeleton className="h-24" />}
            {data && !data.recent_documents.length && <p className="py-8 text-center text-sm text-muted-foreground">No documents yet.</p>}
            {data?.recent_documents.map((d) => (
              <Link key={d.id} to={`/documents/${d.id}`} className="flex items-center justify-between gap-2 rounded-lg p-2 hover:bg-accent">
                <div className="flex min-w-0 items-center gap-2.5">
                  <FileText className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="truncate text-sm">{d.file_name}</div>
                    <div className="text-[11px] text-muted-foreground">{formatBytes(d.file_size)} · {timeAgo(d.created_at)}</div>
                  </div>
                </div>
                <DocStatusBadge status={d.status} reason={d.failure_reason} />
              </Link>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Recent conversations</CardTitle>
            <Link to="/history" className="text-xs text-primary hover:underline">View all</Link>
          </CardHeader>
          <CardContent className="space-y-1">
            {loading && <Skeleton className="h-24" />}
            {data && !data.recent_conversations.length && <p className="py-8 text-center text-sm text-muted-foreground">No conversations yet.</p>}
            {data?.recent_conversations.map((c) => (
              <Link key={c.id} to={`/chat/${c.id}`} className="flex items-center justify-between gap-2 rounded-lg p-2 hover:bg-accent">
                <div className="flex min-w-0 items-center gap-2.5">
                  <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate text-sm">{c.title}</span>
                </div>
                <span className="shrink-0 text-[11px] text-muted-foreground">{timeAgo(c.updated_at)}</span>
              </Link>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>RAG system status</CardTitle></CardHeader>
          <CardContent className="space-y-2.5 text-sm">
            {loading && <Skeleton className="h-24" />}
            {data && (
              <>
                <StatusRow ok={data.system.vector_store_ok} label="Vector store" detail={data.system.vector_store} />
                <StatusRow ok label="Embedding model" detail={`${data.system.embedding_model} · ${data.system.embedding_model_loaded ? 'loaded' : 'loads on first use'}`} icon={Cpu} />
                <StatusRow ok={data.system.groq_configured} label="Groq LLM" detail={data.system.groq_configured ? 'Configured' : 'Not configured — search still works'} />
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Indexing status</CardTitle></CardHeader>
          <CardContent>
            {loading && <Skeleton className="h-24" />}
            {data && (Object.keys(data.status_distribution).length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Nothing indexed yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {Object.entries(data.status_distribution).map(([st, n]) => (
                  <div key={st} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
                    <DocStatusBadge status={st as DocumentItem['status']} />
                    <span className="text-sm font-semibold tabular-nums">{n}</span>
                  </div>
                ))}
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Recent activity</CardTitle>
            <Link to="/notifications" className="text-xs text-primary hover:underline">All</Link>
          </CardHeader>
          <CardContent className="space-y-2">
            {data && !data.recent_activity.length && <p className="py-6 text-center text-sm text-muted-foreground">No activity yet.</p>}
            {data?.recent_activity.map((n) => (
              <div key={n.id} className="flex gap-2.5 text-sm">
                {n.type.includes('failed') ? <XCircle className="mt-0.5 size-4 shrink-0 text-danger" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />}
                <div className="min-w-0">
                  <div className="truncate">{n.message}</div>
                  <div className="text-[11px] text-muted-foreground">{timeAgo(n.created_at)}</div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {isNew && (
        <Card className="p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <Sparkles className="mt-0.5 size-5 text-primary" />
              <div>
                <div className="font-medium">Getting started</div>
                <ol className="mt-1 list-inside list-decimal text-sm text-muted-foreground">
                  <li>Create a knowledge base</li>
                  <li>Upload PDF, DOCX, TXT, Markdown or CSV files</li>
                  <li>Ask questions in AI Chat and verify the citations</li>
                </ol>
              </div>
            </div>
            <Button onClick={() => setKbOpen(true)}>Create knowledge base <ArrowRight /></Button>
          </div>
        </Card>
      )}

      <KBFormDialog open={kbOpen} onOpenChange={setKbOpen} onSaved={(kb) => navigate(`/knowledge-bases/${kb.id}`)} />
      <UploadDialog open={uploadOpen} onOpenChange={setUploadOpen} onUploaded={() => void refetch()} />
    </div>
  )
}

function StatusRow({ ok, label, detail, icon: Icon }: { ok: boolean; label: string; detail: string; icon?: typeof Cpu }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2">
        {Icon ? <Icon className="size-4 text-muted-foreground" /> : ok ? <CheckCircle2 className="size-4 text-success" /> : <XCircle className="size-4 text-warning" />}
        {label}
      </span>
      <Badge variant={ok ? 'secondary' : 'warning'} className="max-w-[60%] truncate">{detail}</Badge>
    </div>
  )
}
