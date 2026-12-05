import { BookOpen, ChevronDown, HelpCircle } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, SearchInput } from '@/components/common'
import { Card } from '@/components/ui/primitives'
import { useDocumentTitle } from '@/hooks'
import { cn } from '@/utils'

const GUIDES = [
  ['Getting started', [
    ['1. Create a knowledge base', 'Go to Knowledge Bases → New knowledge base. Each knowledge base is isolated: search and chat only see its documents.'],
    ['2. Upload documents', 'Drag & drop PDF, DOCX, TXT, Markdown or CSV files (up to 20 MB each). Indexing runs in the background; you will get a notification when it finishes.'],
    ['3. Ask questions', 'Open AI Chat, choose the knowledge base and ask. Click a citation like [S1] to see the exact passage it came from.'],
    ['4. Experiment', 'Use Semantic Search to compare retrieval modes without an LLM, the Playground to tune Top K / threshold / prompts, and Evaluation to measure quality.'],
  ]],
  ['Core concepts', [
    ['Vector embeddings', 'An embedding model (all-MiniLM-L6-v2) maps text to a 384-number vector so that texts with similar meaning end up close together. ContextIQ normalises vectors to length 1.'],
    ['Cosine similarity', 'cos(a, b) = (a · b) / (‖a‖‖b‖), from −1 to 1. Higher means closer in meaning. Because vectors are normalised, it equals the dot product. It ranks passages but is NOT the probability that an answer is correct.'],
    ['Chunking & overlap', 'Documents are split into ~800-character chunks so each vector represents one focused idea. 150 characters of overlap keep sentences that straddle a boundary retrievable from both sides.'],
    ['Top K', 'How many of the best-ranked chunks are retrieved. Higher K gives the LLM more context (better recall) but more noise and more tokens.'],
    ['BM25', 'A keyword ranking function: score = Σ IDF(term) · tf·(k1+1) / (tf + k1·(1 − b + b·len/avglen)). Rare terms matter more; repeated terms saturate; long chunks are normalised.'],
    ['Hybrid search & RRF', 'Semantic search catches paraphrases; BM25 catches exact names and codes. Reciprocal Rank Fusion merges both rankings: score(d) = Σ 1 / (60 + rank). It uses ranks, so the incomparable score scales do not matter.'],
    ['Reranking', 'A cross-encoder reads the question and a chunk together and scores relevance more precisely than separate embeddings, at higher cost — so it is applied only to a small candidate pool.'],
    ['Context construction', 'Retrieved chunks are labelled [S1], [S2]… and packed into the prompt until the token budget (default 3000, estimated) is reached. The LLM may only cite those labels; invalid citations are removed.'],
    ['Precision@K / Recall@K', 'Precision@K = relevant results in top K / K. Recall@K = relevant results found in top K / all relevant results.'],
    ['MRR & Hit Rate', 'Reciprocal rank = 1 / rank of the first relevant result; MRR averages it over questions. Hit Rate@K = share of questions with at least one relevant result in the top K.'],
  ]],
  ['Privacy & limits', [
    ['What is sent to Groq?', 'Your question, short conversation history (for follow-ups) and the top retrieved passages. Never passwords, tokens or API keys. Document instructions are treated as untrusted data.'],
    ['API rate limits', 'The Groq API enforces per-minute and per-day limits (lower on the free plan). ContextIQ retries briefly, falls back to the next configured model, and otherwise asks you to retry shortly.'],
    ['Scanned PDFs', 'PDFs that contain only images have no extractable text. They are marked as “OCR required” instead of being indexed empty.'],
    ['Why “not enough information”?', 'If no passage meets the similarity threshold, the LLM is not called and the assistant says the documents do not contain enough information. Lower the threshold or add documents.'],
  ]],
] as const

export default function Help() {
  useDocumentTitle('Help & Documentation')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>('1. Create a knowledge base')
  const match = (t: string) => t.toLowerCase().includes(q.toLowerCase())
  return (
    <>
      <PageHeader title="Help & Documentation" icon={HelpCircle} description="How ContextIQ AI works, explained simply." />
      <SearchInput value={q} onChange={setQ} placeholder="Search help topics" className="mb-6 max-w-md" />
      <div className="space-y-8">
        {GUIDES.map(([section, items]) => {
          const shown = items.filter(([t, d]) => !q || match(t) || match(d))
          if (!shown.length) return null
          return (
            <section key={section}>
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><BookOpen className="size-4 text-primary" /> {section}</h2>
              <Card className="divide-y divide-border">
                {shown.map(([t, d]) => (
                  <div key={t}>
                    <button className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left text-sm font-medium cursor-pointer" aria-expanded={open === t || !!q} onClick={() => setOpen(open === t ? null : t)}>
                      {t}<ChevronDown className={cn('size-4 shrink-0 transition-transform', (open === t || q) && 'rotate-180')} />
                    </button>
                    {(open === t || q) && <p className="px-5 pb-4 text-sm leading-relaxed text-muted-foreground">{d}</p>}
                  </div>
                ))}
              </Card>
            </section>
          )
        })}
      </div>
      <p className="mt-8 text-sm text-muted-foreground">See the real execution of every stage in the <Link className="text-primary hover:underline" to="/pipeline">Pipeline Explorer</Link>. The full technical documentation is in the project's README, ARCHITECTURE.md and RAG_PIPELINE.md files.</p>
    </>
  )
}
