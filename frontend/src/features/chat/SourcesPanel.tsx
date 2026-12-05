import { AlertTriangle, ExternalLink, FileText, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Badge, InfoTip } from '@/components/ui/primitives'
import type { Source } from '@/types'
import { cn, score } from '@/utils'

export function ScorePills({ s }: { s: Pick<Source, 'similarity' | 'bm25_score' | 'rrf_score' | 'rerank_score'> }) {
  return (
    <div className="flex flex-wrap gap-1">
      {s.similarity != null && <Badge variant="secondary" title="Cosine similarity of embeddings (not answer confidence)">cos {score(s.similarity)}</Badge>}
      {s.bm25_score != null && <Badge variant="secondary" title="BM25 keyword relevance (unbounded)">bm25 {score(s.bm25_score, 2)}</Badge>}
      {s.rrf_score != null && <Badge variant="secondary" title="Reciprocal Rank Fusion score">rrf {score(s.rrf_score, 4)}</Badge>}
      {s.rerank_score != null && <Badge variant="secondary" title="Cross-encoder relevance logit">rerank {score(s.rerank_score, 2)}</Badge>}
    </div>
  )
}

export function SourceCard({ s, active }: { s: Source; active?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [active])
  const missing = s.document_exists === false
  return (
    <div ref={ref} id={`source-${s.label}`} className={cn('rounded-lg border border-border bg-card p-3 transition-colors', active && 'border-primary ring-2 ring-primary/30', !s.cited && 'opacity-80')}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="rounded bg-primary/15 px-1.5 text-[11px] font-semibold text-primary dark:text-indigo-300">{s.label}</span>
          <FileText className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-medium" title={s.file_name}>{s.file_name}</span>
        </div>
        {s.cited ? <Badge variant="success">cited</Badge> : <Badge variant="secondary">retrieved</Badge>}
      </div>
      <div className="mt-1 text-[11px] text-muted-foreground">
        {s.page_number ? `Page ${s.page_number} · ` : ''}chunk #{s.chunk_index}
        {s.truncated && ' · truncated to fit context budget'}
      </div>
      <p className="mt-2 line-clamp-6 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">{s.excerpt || s.text}</p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <ScorePills s={s} />
        {missing ? (
          <span className="flex items-center gap-1 text-[11px] text-warning"><AlertTriangle className="size-3" /> document deleted</span>
        ) : (
          <Link to={`/documents/${s.document_id}`} className="inline-flex shrink-0 items-center gap-1 text-[11px] text-primary hover:underline">Open <ExternalLink className="size-3" /></Link>
        )}
      </div>
    </div>
  )
}

export function SourcesPanel({ sources, activeLabel, onClose }: { sources: Source[]; activeLabel?: string | null; onClose: () => void }) {
  return (
    <aside aria-label="Retrieved sources" className="flex h-full flex-col">
      <div className="flex h-12 items-center justify-between border-b border-border px-4">
        <div className="flex items-center gap-1.5 text-sm font-semibold">
          Sources <span className="text-muted-foreground">({sources.length})</span>
          <InfoTip content="Passages retrieved for the selected answer. Cosine similarity measures embedding closeness — it is not the probability that the answer is correct." />
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close sources panel" onClick={onClose}><X /></Button>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {sources.length === 0 ? (
          <p className="px-2 py-8 text-center text-sm text-muted-foreground">Select an answer to inspect the passages it was grounded on.</p>
        ) : (
          sources.map((s) => <SourceCard key={s.label} s={s} active={activeLabel === s.label} />)
        )}
      </div>
    </aside>
  )
}
