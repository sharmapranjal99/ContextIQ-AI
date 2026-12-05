import { Boxes, Copy, ExternalLink, Info, ScatterChart as ScatterIcon, Sparkles } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts'
import { toast } from 'sonner'
import { Legend, SERIES } from '@/components/charts'
import { EmptyState, Highlight, KBSelect, KeyValue, LoadingRows, PageHeader, Pagination, SearchInput } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, Select } from '@/components/ui/overlays'
import { Badge, Card, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives'
import { useApi, useDebounce, useDocumentTitle } from '@/hooks'
import type { ChunkItem, DocumentItem, Page } from '@/types'
import { formatDateTime, score } from '@/utils'

interface Similar { chunk_id: string; similarity: number; file_name: string; document_id: string; chunk_index: number; page_number: number | null; text: string }
interface Projection { points: { chunk_id: string; x: number; y: number; document_id: string; file_name: string; chunk_index: number; preview: string }[]; total_points: number; explained_variance: number[] | null; original_dimension?: number; message?: string }

function EmbeddingStrip({ values }: { values: number[] }) {
  const max = Math.max(...values.map(Math.abs), 1e-6)
  return (
    <div className="grid grid-cols-[repeat(48,minmax(0,1fr))] gap-px overflow-hidden rounded-md" aria-label="Embedding values heat strip">
      {values.map((v, i) => (
        <div key={i} title={`dim ${i}: ${v.toFixed(4)}`} className="h-3" style={{ background: v >= 0 ? `color-mix(in oklab, var(--series-1) ${Math.round((v / max) * 100)}%, var(--muted))` : `color-mix(in oklab, var(--series-8) ${Math.round((-v / max) * 100)}%, var(--muted))` }} />
      ))}
    </div>
  )
}

function ChunkDetail({ chunkId, onClose, onOpenChunk }: { chunkId: string | null; onClose: () => void; onOpenChunk: (id: string) => void }) {
  const { data: c, loading } = useApi<ChunkItem>(chunkId ? `/chunks/${encodeURIComponent(chunkId)}` : null)
  const { data: sim, loading: simLoading } = useApi<{ items: Similar[] }>(chunkId ? `/chunks/${encodeURIComponent(chunkId)}/similar` : null, { top_k: 5 })
  const [showAll, setShowAll] = useState(false)
  return (
    <Dialog open={!!chunkId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={c ? `${c.file_name} · chunk #${c.chunk_index}` : 'Chunk'} className="max-w-3xl">
        {loading || !c ? <Skeleton className="h-64" /> : (
          <Tabs defaultValue="text">
            <TabsList>
              <TabsTrigger value="text">Text & metadata</TabsTrigger>
              <TabsTrigger value="embedding">Embedding</TabsTrigger>
              <TabsTrigger value="similar">Similar chunks</TabsTrigger>
            </TabsList>
            <TabsContent value="text" className="mt-4 space-y-4">
              <div className="relative rounded-lg border border-border bg-muted/40 p-3">
                <Button size="sm" variant="ghost" className="absolute right-1 top-1" onClick={() => { void navigator.clipboard.writeText(c.text); toast.success('Copied') }}><Copy /> Copy</Button>
                <p className="max-h-72 overflow-auto whitespace-pre-wrap pr-16 text-sm leading-relaxed">{c.text}</p>
              </div>
              <div className="grid gap-x-8 sm:grid-cols-2">
                <KeyValue label="Chunk ID" value={<span className="font-mono text-[11px]">{c.chunk_id}</span>} />
                <KeyValue label="Chunk index" value={c.chunk_index} />
                <KeyValue label="Page" value={c.page_number ?? 'N/A'} />
                <KeyValue label="Characters" value={c.char_count} />
                <KeyValue label="Tokens" value={`~${c.token_estimate} (estimate)`} />
                <KeyValue label="Chunking" value={`${c.chunk_size} / ${c.chunk_overlap} overlap`} />
                <KeyValue label="Model" value={c.embedding_model.split('/').pop()} />
                <KeyValue label="Dimension" value={c.embedding_dimension} />
                <KeyValue label="Created" value={formatDateTime(c.created_at)} />
                <KeyValue label="Document" value={<Link className="text-primary hover:underline" to={`/documents/${c.document_id}`}>Open <ExternalLink className="inline size-3" /></Link>} />
              </div>
            </TabsContent>
            <TabsContent value="embedding" className="mt-4 space-y-3">
              {c.embedding ? (
                <>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <Badge variant="secondary">{c.embedding.length} dimensions</Badge>
                    <Badge variant="secondary">L2 norm {c.embedding_norm?.toFixed(4)}</Badge>
                    <Badge variant="secondary">min {c.embedding_stats?.min.toFixed(4)}</Badge>
                    <Badge variant="secondary">max {c.embedding_stats?.max.toFixed(4)}</Badge>
                    <Badge variant="secondary">mean {c.embedding_stats?.mean.toFixed(5)}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">Vectors are L2-normalised (norm ≈ 1), so the dot product of two embeddings equals their cosine similarity. Blue = positive, red = negative.</p>
                  <EmbeddingStrip values={c.embedding} />
                  <pre className="max-h-56 overflow-auto rounded-lg bg-muted/50 p-3 font-mono text-[11px]">[{(showAll ? c.embedding : c.embedding.slice(0, 32)).map((v) => v.toFixed(5)).join(', ')}{!showAll && ', …'}]</pre>
                  <Button size="sm" variant="outline" onClick={() => setShowAll((s) => !s)}>{showAll ? 'Show fewer values' : `Show all ${c.embedding.length} values`}</Button>
                </>
              ) : <p className="text-sm text-muted-foreground">No embedding stored for this chunk.</p>}
            </TabsContent>
            <TabsContent value="similar" className="mt-4 space-y-2">
              {simLoading && <LoadingRows rows={3} />}
              {sim?.items.map((s) => (
                <button key={s.chunk_id} onClick={() => onOpenChunk(s.chunk_id)} className="w-full rounded-lg border border-border p-3 text-left hover:bg-accent cursor-pointer">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium">{s.file_name} · #{s.chunk_index}{s.page_number ? ` · p.${s.page_number}` : ''}</span>
                    <Badge variant="secondary">cosine {score(s.similarity)}</Badge>
                  </div>
                  <p className="mt-1.5 line-clamp-3 text-xs text-muted-foreground">{s.text}</p>
                </button>
              ))}
              {sim && !sim.items.length && <p className="text-sm text-muted-foreground">No other chunks in this knowledge base.</p>}
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  )
}

function ProjectionView({ kbId, onOpen }: { kbId?: string; onOpen: (id: string) => void }) {
  const { data, loading } = useApi<Projection>(kbId ? '/chunks/projection' : null, { knowledge_base_id: kbId, limit: 600 })
  // Scatter = all pairs visible together: color only the 3 largest documents, fold the rest into "Other".
  const groups = useMemo(() => {
    if (!data?.points.length) return []
    const counts = new Map<string, { name: string; n: number }>()
    data.points.forEach((p) => counts.set(p.document_id, { name: p.file_name, n: (counts.get(p.document_id)?.n ?? 0) + 1 }))
    const top = [...counts.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 3).map(([id]) => id)
    const out = top.map((id, i) => ({ key: id, name: counts.get(id)!.name, color: SERIES[i]!, points: data.points.filter((p) => p.document_id === id) }))
    const rest = data.points.filter((p) => !top.includes(p.document_id))
    if (rest.length) out.push({ key: 'other', name: `Other (${new Set(rest.map((r) => r.document_id)).size} docs)`, color: 'var(--chart-axis)', points: rest })
    return out
  }, [data])
  if (!kbId) return null
  if (loading) return <Skeleton className="h-96" />
  if (!data?.points.length) return <EmptyState icon={ScatterIcon} title="Not enough data" description={data?.message ?? 'Index at least 3 chunks to see a projection.'} />
  return (
    <Card className="p-5">
      <div className="mb-3 flex gap-2 rounded-lg border border-info/30 bg-info/10 p-3 text-xs">
        <Info className="mt-0.5 size-4 shrink-0 text-info" />
        <p>This is a <strong>2-D PCA projection</strong> of the original {data.original_dimension}-dimensional embeddings ({data.total_points} chunks). It preserves only {data.explained_variance ? ((data.explained_variance[0]! + data.explained_variance[1]!) * 100).toFixed(1) : '?'}% of the variance, so distances here are an approximation — nearby points are often, but not always, semantically similar.</p>
      </div>
      <Legend items={groups.map((g) => ({ label: g.name, color: g.color }))} />
      <div className="h-[420px]">
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 8, right: 8, bottom: 8, left: -8 }}>
            <CartesianGrid stroke="var(--chart-grid)" />
            <XAxis type="number" dataKey="x" name="PC1" tick={{ fill: 'var(--chart-axis)', fontSize: 11 }} stroke="var(--chart-axis)" tickFormatter={(v: number) => v.toFixed(1)} />
            <YAxis type="number" dataKey="y" name="PC2" tick={{ fill: 'var(--chart-axis)', fontSize: 11 }} stroke="var(--chart-axis)" tickFormatter={(v: number) => v.toFixed(1)} />
            <ZAxis range={[64, 64]} />
            <Tooltip cursor={{ strokeDasharray: '3 3' }} content={({ payload }) => {
              const p = payload?.[0]?.payload as Projection['points'][number] | undefined
              if (!p) return null
              return <div className="max-w-xs rounded-lg border border-border bg-popover p-2.5 text-xs shadow-lg"><div className="font-medium">{p.file_name} · #{p.chunk_index}</div><div className="mt-1 text-muted-foreground">{p.preview}…</div></div>
            }} />
            {groups.map((g) => (
              <Scatter key={g.key} name={g.name} data={g.points} fill={g.color} stroke="var(--card)" strokeWidth={2} onClick={(d: { chunk_id?: string; payload?: { chunk_id: string } }) => onOpen(d.payload?.chunk_id ?? d.chunk_id ?? '')} className="cursor-pointer" />
            ))}
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    </Card>
  )
}

export default function ChunkExplorer() {
  useDocumentTitle('Chunk Explorer')
  const [params] = useSearchParams()
  const [kbId, setKbId] = useState<string | undefined>()
  const [docId, setDocId] = useState('all')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState<string | null>(params.get('chunk'))
  const dq = useDebounce(q)
  const { data, loading } = useApi<Page<ChunkItem>>(kbId ? '/chunks' : null, { knowledge_base_id: kbId, document_id: docId !== 'all' ? docId : undefined, q: dq, page, page_size: 12 })
  const { data: docs } = useApi<Page<DocumentItem>>(kbId ? '/documents' : null, { knowledge_base_id: kbId, status: 'indexed', page_size: 100 })
  useEffect(() => { setPage(1) }, [kbId, docId, dq])

  return (
    <>
      <PageHeader title="Chunk & Embedding Explorer" icon={Boxes} description="Inspect exactly what was indexed: chunk text, metadata, raw embedding values and nearest neighbours." />
      <div className="mb-4 flex flex-col gap-2 md:flex-row">
        <KBSelect value={kbId} onChange={(v) => { setKbId(v); setDocId('all') }} className="md:w-64" />
        <Select ariaLabel="Filter by document" className="md:w-64" value={docId} onValueChange={setDocId} options={[{ value: 'all', label: 'All documents' }, ...(docs?.items ?? []).map((d) => ({ value: d.id, label: d.file_name }))]} />
        <SearchInput value={q} onChange={setQ} placeholder="Search chunk text" className="md:flex-1" />
      </div>
      <Tabs defaultValue="chunks">
        <TabsList>
          <TabsTrigger value="chunks"><Boxes className="size-3.5" /> Chunks</TabsTrigger>
          <TabsTrigger value="projection"><Sparkles className="size-3.5" /> Embedding map (PCA)</TabsTrigger>
        </TabsList>
        <TabsContent value="chunks" className="mt-4">
          {loading && !data && <LoadingRows />}
          {data && !data.items.length && <EmptyState icon={Boxes} title="No chunks found" description={dq ? 'No chunk contains this text.' : 'Upload and index documents to create chunks.'} />}
          <div className="grid gap-3 md:grid-cols-2">
            {data?.items.map((c) => (
              <Card key={c.chunk_id} className="flex flex-col p-4">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Badge variant="secondary">#{c.chunk_index}</Badge>
                  <span className="truncate font-medium text-foreground">{c.file_name}</span>
                  {c.page_number && <span>· p.{c.page_number}</span>}
                  <span>· {c.char_count} chars · ~{c.token_estimate} tok</span>
                </div>
                <p className="mt-2 line-clamp-4 flex-1 text-sm leading-relaxed text-muted-foreground"><Highlight text={c.text} terms={dq ? [dq] : []} /></p>
                <div className="mt-3 flex items-center justify-between">
                  <span className="font-mono text-[10px] text-muted-foreground">{c.embedding_dimension}-d · {c.embedding_model.split('/').pop()}</span>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => { void navigator.clipboard.writeText(c.text); toast.success('Copied') }} aria-label="Copy chunk text"><Copy /></Button>
                    <Button size="sm" variant="outline" onClick={() => setOpen(c.chunk_id)}>Inspect</Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
          {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
        </TabsContent>
        <TabsContent value="projection" className="mt-4"><ProjectionView kbId={kbId} onOpen={setOpen} /></TabsContent>
      </Tabs>
      <ChunkDetail chunkId={open} onClose={() => setOpen(null)} onOpenChunk={setOpen} />
    </>
  )
}
