import { CheckCircle2, ChevronDown, CircleSlash, OctagonX, PauseCircle } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/ui/primitives'
import type { TraceStage } from '@/types'
import { cn, ms } from '@/utils'

export const STAGE_INFO: Record<string, string> = {
  query: 'The question as typed by the user.',
  access: 'Verifies the knowledge base belongs to the requesting user before anything is searched.',
  rewrite: 'Follow-up questions are rewritten into standalone queries using the conversation (small Groq model).',
  embedding: 'The query is converted to a 384-dimensional vector locally with all-MiniLM-L6-v2.',
  vector_search: 'ChromaDB returns the chunks whose embeddings have the highest cosine similarity, filtered by user and knowledge base.',
  keyword_search: 'BM25 scores chunks by exact term matches, weighted by term rarity and length-normalised.',
  fusion: 'Reciprocal Rank Fusion merges both ranked lists: score = Σ 1/(60 + rank).',
  threshold: 'Chunks below the minimum cosine similarity are discarded so weak matches never reach the LLM.',
  rerank: 'A local cross-encoder re-scores (query, chunk) pairs jointly for more precise ordering.',
  retrieval: 'The final ranked chunks passed on to context building.',
  context: 'Chunks are labelled [S1], [S2]… and packed into the prompt until the token budget is reached.',
  prompt: 'A grounded prompt is built: guardrails + untrusted sources in delimiters + the question.',
  llm: 'The prompt is sent to the Groq API. Retries, rate-limit handling and fallback to the next configured model apply.',
  citations: 'Citation markers in the answer are validated; any id not in the provided sources is removed.',
}

const ICON = {
  completed: <CheckCircle2 className="size-4 text-success" />,
  skipped: <CircleSlash className="size-4 text-muted-foreground" />,
  failed: <OctagonX className="size-4 text-danger" />,
  stopped: <PauseCircle className="size-4 text-warning" />,
}

function Preview({ value }: { value: unknown }) {
  if (value == null) return <span className="text-muted-foreground">—</span>
  if (typeof value === 'string') return <span className="whitespace-pre-wrap break-words">{value}</span>
  return <pre className="max-h-64 overflow-auto rounded-md bg-muted/60 p-2 text-[11px] leading-relaxed">{JSON.stringify(value, null, 2)}</pre>
}

export function TraceView({ stages }: { stages: TraceStage[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const total = stages.reduce((a, s) => a + (s.duration_ms ?? 0), 0)
  const max = Math.max(1, ...stages.map((s) => s.duration_ms ?? 0))
  return (
    <ol className="relative space-y-1.5">
      {stages.map((s, i) => {
        const isOpen = open === `${s.key}-${i}`
        return (
          <li key={`${s.key}-${i}`} className={cn('rounded-lg border border-border bg-card', s.status === 'skipped' && 'opacity-60')}>
            <button className="flex w-full items-center gap-3 px-3 py-2.5 text-left cursor-pointer" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : `${s.key}-${i}`)}>
              {ICON[s.status] ?? ICON.completed}
              <span className="w-44 shrink-0 truncate text-sm font-medium">{s.label}</span>
              <span className="hidden h-1.5 flex-1 overflow-hidden rounded-full bg-muted sm:block" aria-hidden>
                {s.duration_ms != null && <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (s.duration_ms / max) * 100)}%` }} />}
              </span>
              <span className="ml-auto w-20 text-right text-xs tabular-nums text-muted-foreground">{s.duration_ms != null ? ms(s.duration_ms) : s.status}</span>
              <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', isOpen && 'rotate-180')} />
            </button>
            {isOpen && (
              <div className="space-y-2 border-t border-border px-3 py-3 text-xs">
                <p className="text-muted-foreground">{STAGE_INFO[s.key] ?? ''}</p>
                {s.error && <p className="text-danger">Error: {s.error}</p>}
                {s.input != null && <div><div className="mb-1 font-semibold">Input</div><Preview value={s.input} /></div>}
                {s.output != null && <div><div className="mb-1 font-semibold">Output</div><Preview value={s.output} /></div>}
              </div>
            )}
          </li>
        )
      })}
      <li className="flex justify-end pt-1"><Badge variant="secondary">Measured total: {ms(total)}</Badge></li>
    </ol>
  )
}
