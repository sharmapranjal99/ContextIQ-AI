import {
  AlertTriangle, Bookmark, BookmarkCheck, Check, Copy, Download, FileJson, FileText, Lightbulb, Loader2, MoreHorizontal,
  PanelLeft, PanelRight, Pencil, Plus, RefreshCw, Send, Settings2, ShieldCheck, Square, ThumbsDown, ThumbsUp, Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { KBSelect, SearchInput } from '@/components/common'
import { Markdown } from '@/components/markdown/Markdown'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogFooter, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
  Popover, PopoverContent, PopoverTrigger, Select, confirmDialog,
} from '@/components/ui/overlays'
import { Badge, Input, InfoTip, Label, Slider, Switch, Textarea, Tooltip } from '@/components/ui/primitives'
import { SourcesPanel } from '@/features/chat/SourcesPanel'
import { streamRag } from '@/features/chat/stream'
import { useApi, useDebounce, useDocumentTitle, useMediaQuery } from '@/hooks'
import { LogoMark } from '@/components/brand/Logo'
import { api, downloadFile, getErrorMessage } from '@/services/api'
import type { Conversation, Message, ModelInfo, Page, RagConfig, RetrievalMode, UserSettings } from '@/types'
import { cn, ms, score, timeAgo } from '@/utils'

interface ChatOptions {
  mode: RetrievalMode
  top_k: number
  threshold: number
  rerank: boolean
  temperature: number
  model: string | null
  rewrite: boolean
}

function ConversationList({ activeId, refreshKey, onSelect, onNew }: { activeId: string | null; refreshKey: number; onSelect: (id: string) => void; onNew: () => void }) {
  const [q, setQ] = useState('')
  const dq = useDebounce(q)
  const { data, refetch } = useApi<Page<Conversation>>('/conversations', { q: dq, page_size: 50 })
  useEffect(() => {
    if (refreshKey) void refetch(true)
  }, [refreshKey, refetch])
  const [renaming, setRenaming] = useState<Conversation | null>(null)
  const [title, setTitle] = useState('')
  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-border p-3">
        <Button className="w-full" onClick={onNew}><Plus /> New chat</Button>
        <SearchInput value={q} onChange={setQ} placeholder="Search chats" />
      </div>
      <ul className="flex-1 space-y-0.5 overflow-y-auto p-2" aria-label="Conversations">
        {data && !data.items.length && <li className="px-3 py-6 text-center text-xs text-muted-foreground">{dq ? 'No matching chats' : 'No conversations yet'}</li>}
        {data?.items.map((c) => (
          <li key={c.id} className={cn('group flex items-center rounded-lg hover:bg-accent', activeId === c.id && 'bg-accent')}>
            <button className="min-w-0 flex-1 px-3 py-2 text-left cursor-pointer" onClick={() => onSelect(c.id)}>
              <div className="truncate text-sm">{c.title}</div>
              <div className="truncate text-[11px] text-muted-foreground">{c.knowledge_base_name ?? 'Deleted knowledge base'} · {timeAgo(c.updated_at)}</div>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" className="mr-1 opacity-0 group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100" aria-label={`Actions for ${c.title}`}><MoreHorizontal /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => { setRenaming(c); setTitle(c.title) }}><Pencil /> Rename</DropdownMenuItem>
                <DropdownMenuItem destructive onSelect={async () => {
                  if (!(await confirmDialog({ title: 'Delete conversation?', description: `“${c.title}” and its messages will be permanently deleted.`, destructive: true, confirmText: 'Delete' }))) return
                  await api.delete(`/conversations/${c.id}`)
                  toast.success('Conversation deleted')
                  void refetch(true)
                  if (activeId === c.id) onNew()
                }}><Trash2 /> Delete</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>
      <Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent title="Rename conversation">
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault()
            if (!renaming || !title.trim()) return
            try {
              await api.patch(`/conversations/${renaming.id}`, { title: title.trim() })
              setRenaming(null)
              void refetch(true)
            } catch (err) {
              toast.error(getErrorMessage(err))
            }
          }}>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} aria-label="Conversation title" autoFocus />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenaming(null)}>Cancel</Button>
              <Button type="submit">Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function AssistantMeta({ m }: { m: Message }) {
  const r = m.retrieval
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
      {m.grounded && <Badge variant="success"><ShieldCheck className="size-3" /> grounded</Badge>}
      {m.insufficient_context && <Badge variant="warning"><AlertTriangle className="size-3" /> insufficient context</Badge>}
      {m.llm_called === false && <Badge variant="secondary">no LLM call — nothing relevant retrieved</Badge>}
      {m.stopped && <Badge variant="secondary">stopped</Badge>}
      {m.model && <Badge variant="outline">{m.model}</Badge>}
      {r && <span>{r.chunk_count} chunks · {r.mode}</span>}
      {r?.top_similarity != null && <span>· top cos {score(r.top_similarity)}</span>}
      {m.timings_ms && <span>· retrieval {ms(m.timings_ms.retrieval)} · generation {ms(m.timings_ms.generation)}</span>}
      {m.usage?.total_tokens != null && <span>· {m.usage.total_tokens} tokens</span>}
    </div>
  )
}

export default function Chat() {
  const { id: routeId } = useParams()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const isWide = useMediaQuery('(min-width: 1280px)')
  const isMd = useMediaQuery('(min-width: 768px)')

  const { data: settings } = useApi<UserSettings>('/settings')
  const { data: modelsResp } = useApi<{ models: ModelInfo[]; default: string; groq_configured: boolean }>('/rag/models')
  const { data: ragCfg } = useApi<RagConfig>('/rag/config')

  const [convId, setConvId] = useState<string | null>(routeId ?? null)
  const [conv, setConv] = useState<Conversation | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [kbId, setKbId] = useState<string | undefined>(search.get('kb') ?? undefined)
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selectedMsg, setSelectedMsg] = useState<string | null>(null)
  const [activeLabel, setActiveLabel] = useState<string | null>(null)
  const [showSources, setShowSources] = useState(true)
  const [showList, setShowList] = useState(true)
  const [listKey, setListKey] = useState(0)
  const [loadingConv, setLoadingConv] = useState(false)
  const [opts, setOpts] = useState<ChatOptions>({ mode: 'hybrid', top_k: 5, threshold: 0.25, rerank: false, temperature: 0.2, model: null, rewrite: true })
  const abortRef = useRef<AbortController | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  useDocumentTitle(conv?.title ?? 'AI Chat')

  useEffect(() => {
    if (!settings) return
    setOpts((o) => ({ ...o, mode: settings.default_retrieval_mode, top_k: settings.default_top_k, threshold: settings.default_threshold, temperature: settings.default_temperature, model: settings.default_model, rewrite: settings.chat.rewrite_follow_ups }))
    setShowSources(settings.chat.show_sources_panel)
    if (!kbId && settings.default_knowledge_base_id && !routeId) setKbId(settings.default_knowledge_base_id)
  }, [settings]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isMd) setShowList(false)
    if (!isWide) setShowSources(false)
  }, [isMd, isWide])

  // Load conversation from the route.
  useEffect(() => {
    setConvId(routeId ?? null)
    if (!routeId) {
      setConv(null)
      setMessages([])
      setSelectedMsg(null)
      return
    }
    setLoadingConv(true)
    api.get<Conversation>(`/conversations/${routeId}`)
      .then((r) => {
        setConv(r.data)
        setMessages(r.data.messages ?? [])
        if (r.data.knowledge_base_exists) setKbId(r.data.knowledge_base_id)
        const lastA = [...(r.data.messages ?? [])].reverse().find((m) => m.role === 'assistant')
        setSelectedMsg(lastA?.id ?? null)
      })
      .catch((e) => {
        toast.error(getErrorMessage(e))
        navigate('/chat', { replace: true })
      })
      .finally(() => setLoadingConv(false))
  }, [routeId, navigate])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: streaming ? 'auto' : 'smooth', block: 'end' })
  }, [messages, streaming])

  const { data: suggestions } = useApi<{ items: string[]; reason?: string }>(kbId && !messages.length ? '/rag/suggestions' : null, { knowledge_base_id: kbId })

  const selected = useMemo(() => messages.find((m) => m.id === selectedMsg) ?? null, [messages, selectedMsg])

  const send = useCallback(async (text: string, regenerate = false) => {
    if (!kbId || streaming || (!text.trim() && !regenerate)) return
    setError(null)
    setStreaming(true)
    setStatus('Retrieving relevant passages…')
    const tempUser: Message = { id: `tmp-u-${Date.now()}`, conversation_id: convId ?? '', role: 'user', content: text.trim(), created_at: new Date().toISOString() }
    const tempAsst: Message = { id: `tmp-a-${Date.now()}`, conversation_id: convId ?? '', role: 'assistant', content: '', created_at: new Date().toISOString() }
    setMessages((prev) => {
      let base = prev
      if (regenerate) {
        const lastUser = [...prev].map((m) => m.role).lastIndexOf('user')
        base = prev.slice(0, lastUser + 1)
      } else base = [...prev, tempUser]
      return [...base, tempAsst]
    })
    if (!regenerate) setInput('')
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      await streamRag(
        { question: text.trim() || 'regenerate', knowledge_base_id: kbId, conversation_id: convId, regenerate, mode: opts.mode, top_k: opts.top_k, threshold: opts.threshold, rerank: opts.rerank, temperature: opts.temperature, model: opts.model || undefined },
        {
          onEvent: (event, data) => {
            if (event === 'conversation') {
              if (!convId) {
                setConvId(data.conversation_id)
                setConv((c) => c ?? ({ id: data.conversation_id, title: data.title, knowledge_base_id: kbId, message_count: 0, created_at: '', updated_at: '' } as Conversation))
                window.history.replaceState(null, '', `/chat/${data.conversation_id}`)
              }
              setMessages((prev) => prev.map((m) => (m.id === tempUser.id ? { ...m, id: data.user_message_id } : m)))
            } else if (event === 'retrieval') {
              setStatus(data.chunk_count ? `Found ${data.chunk_count} relevant passage(s)${data.rewritten_query ? ` · searched for “${data.rewritten_query}”` : ''} · generating…` : 'No passage met the relevance threshold')
            } else if (event === 'model') {
              setStatus(`Generating with ${data.model}${data.fallback_used ? ' (fallback model)' : ''}…`)
            } else if (event === 'token') {
              setMessages((prev) => prev.map((m) => (m.id === tempAsst.id ? { ...m, content: m.content + data.text } : m)))
            } else if (event === 'done') {
              setMessages((prev) => prev.map((m) => (m.id === tempAsst.id ? (data as Message) : m)))
              setSelectedMsg(data.id)
            } else if (event === 'error') {
              setError(data.message)
              setMessages((prev) => prev.filter((m) => m.id !== tempAsst.id))
            }
          },
        },
        ctrl.signal,
      )
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        toast.info('Generation stopped')
        // The server saves the partial answer when it detects the disconnect; reload to sync.
        setTimeout(() => {
          const id = convId ?? window.location.pathname.split('/chat/')[1]
          if (id) api.get<Conversation>(`/conversations/${id}`).then((r) => setMessages(r.data.messages ?? [])).catch(() => undefined)
        }, 800)
      } else {
        setError(getErrorMessage(e))
        setMessages((prev) => prev.filter((m) => m.id !== tempAsst.id))
      }
    } finally {
      setStreaming(false)
      setStatus(null)
      abortRef.current = null
      setListKey((k) => k + 1)
    }
  }, [kbId, streaming, convId, opts])

  const stop = () => abortRef.current?.abort()

  const newChat = () => {
    if (streaming) stop()
    navigate('/chat')
    setConvId(null)
    setConv(null)
    setMessages([])
    setError(null)
  }

  const setFeedback = async (m: Message, rating: 'up' | 'down') => {
    const next = m.feedback === rating ? null : rating
    try {
      await api.put(`/messages/${m.id}/feedback`, { rating: next })
      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, feedback: next } : x)))
      if (next) toast.success('Thanks for the feedback')
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }

  const toggleBookmark = async (m: Message) => {
    try {
      if (m.bookmark_id) {
        await api.delete(`/bookmarks/${m.bookmark_id}`)
        setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, bookmark_id: null } : x)))
        toast.success('Bookmark removed')
      } else {
        const { data } = await api.post('/bookmarks', { message_id: m.id })
        setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, bookmark_id: data.id } : x)))
        toast.success('Saved to bookmarks')
      }
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }

  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id
  const models = modelsResp?.models ?? []
  const groqOff = modelsResp && !modelsResp.groq_configured
  const sendWithEnter = settings?.chat.send_with_enter ?? true

  return (
    <div className="flex h-full">
      {showList && (
        <div className={cn('w-64 shrink-0 border-r border-border bg-sidebar/60', !isMd && 'fixed inset-y-14 left-0 z-30 bg-sidebar shadow-xl')}>
          <ConversationList activeId={convId} refreshKey={listKey} onSelect={(id) => { navigate(`/chat/${id}`); if (!isMd) setShowList(false) }} onNew={newChat} />
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
          <Tooltip content={showList ? 'Hide conversations' : 'Show conversations'}>
            <Button variant="ghost" size="icon-sm" aria-label="Toggle conversations" onClick={() => setShowList((s) => !s)}><PanelLeft /></Button>
          </Tooltip>
          <KBSelect value={kbId} onChange={setKbId} className="h-8 w-40 sm:w-52" />
          <Select
            ariaLabel="Model"
            className="hidden h-8 w-48 md:flex"
            value={opts.model ?? modelsResp?.default}
            onValueChange={(v) => setOpts((o) => ({ ...o, model: v }))}
            options={models.map((m) => ({ value: m.id, label: m.id, disabled: !m.available }))}
            placeholder="Model"
            disabled={!models.length}
          />
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Retrieval settings"><Settings2 /></Button>
            </PopoverTrigger>
            <PopoverContent className="w-80 space-y-4 p-4">
              <div className="text-sm font-semibold">Retrieval settings</div>
              <div className="space-y-1.5">
                <Label>Retrieval mode</Label>
                <Select value={opts.mode} onValueChange={(v) => setOpts((o) => ({ ...o, mode: v as RetrievalMode }))} options={[{ value: 'hybrid', label: 'Hybrid (vector + BM25, RRF)' }, { value: 'semantic', label: 'Semantic (cosine)' }, { value: 'keyword', label: 'Keyword (BM25)' }]} />
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between text-sm"><Label>Top K</Label><span className="tabular-nums text-muted-foreground">{opts.top_k}</span></div>
                <Slider label="Top K" min={1} max={15} step={1} value={[opts.top_k]} onValueChange={([v]) => setOpts((o) => ({ ...o, top_k: v! }))} />
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between text-sm"><Label className="flex items-center gap-1">Similarity threshold <InfoTip content="Minimum cosine similarity for a passage to be used (ignored in keyword mode)." /></Label><span className="tabular-nums text-muted-foreground">{opts.threshold.toFixed(2)}</span></div>
                <Slider label="Similarity threshold" min={0} max={0.9} step={0.05} value={[opts.threshold]} onValueChange={([v]) => setOpts((o) => ({ ...o, threshold: v! }))} />
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between text-sm"><Label>Temperature</Label><span className="tabular-nums text-muted-foreground">{opts.temperature.toFixed(1)}</span></div>
                <Slider label="Temperature" min={0} max={1} step={0.1} value={[opts.temperature]} onValueChange={([v]) => setOpts((o) => ({ ...o, temperature: v! }))} />
              </div>
              <div className="flex items-center justify-between"><Label htmlFor="rr" className="flex items-center gap-1">Cross-encoder reranking <InfoTip content="Re-scores candidates with a local cross-encoder. More precise, slower (model downloads on first use)." /></Label><Switch id="rr" checked={opts.rerank} onCheckedChange={(v) => setOpts((o) => ({ ...o, rerank: v }))} /></div>
            </PopoverContent>
          </Popover>
          <div className="flex-1" />
          {convId && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Export conversation"><Download /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => void downloadFile(`/conversations/${convId}/export`, 'conversation.md', { params: { format: 'markdown' } })}><FileText /> Export as Markdown</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void downloadFile(`/conversations/${convId}/export`, 'conversation.json', { params: { format: 'json' } })}><FileJson /> Export as JSON</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={newChat}><Plus /> New chat</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Tooltip content={showSources ? 'Hide sources' : 'Show sources'}>
            <Button variant="ghost" size="icon-sm" aria-label="Toggle sources panel" onClick={() => setShowSources((s) => !s)}><PanelRight /></Button>
          </Tooltip>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
            {conv && conv.knowledge_base_exists === false && (
              <div className="flex gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm"><AlertTriangle className="mt-0.5 size-4 text-warning" /> The knowledge base for this conversation was deleted. Select another knowledge base to continue.</div>
            )}
            {loadingConv && <div className="flex justify-center py-10"><Loader2 className="size-5 animate-spin text-primary" /></div>}
            {!loadingConv && messages.length === 0 && (
              <div className="flex flex-col items-center pt-10 text-center">
                <LogoMark className="size-12" />
                <h2 className="mt-4 text-xl font-semibold">Ask your documents anything</h2>
                <p className="mt-1 max-w-md text-sm text-muted-foreground">Answers are grounded in the selected knowledge base and cite their sources. If the documents don't contain the answer, ContextIQ will say so.</p>
                {!kbId && <p className="mt-4 text-sm"><Link to="/knowledge-bases" className="text-primary hover:underline">Create a knowledge base</Link> and upload documents to begin.</p>}
                {groqOff && <p className="mt-4 max-w-md rounded-lg border border-warning/30 bg-warning/10 p-3 text-xs">The Groq API key is not configured on the server, so AI answers are unavailable. Semantic search still works.</p>}
                {!!suggestions?.items.length && (
                  <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
                    {suggestions.items.map((q) => (
                      <button key={q} onClick={() => void send(q)} className="flex items-start gap-2 rounded-xl border border-border bg-card p-3 text-left text-sm hover:border-primary/50 hover:bg-accent cursor-pointer">
                        <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" /> {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {messages.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm text-white">{m.content}</div>
                </div>
              ) : (
                <div key={m.id} className="flex gap-3">
                  <LogoMark className="mt-0.5 size-7 shrink-0" />
                  <div className={cn('min-w-0 flex-1 rounded-2xl rounded-tl-sm border px-4 py-3', selectedMsg === m.id ? 'border-primary/40 bg-card' : 'border-border bg-card/60')} onClick={() => m.sources && setSelectedMsg(m.id)}>
                    {m.content ? (
                      <Markdown content={m.content} onCite={(label) => { setSelectedMsg(m.id); setActiveLabel(label); setShowSources(true) }} />
                    ) : (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {status ?? 'Thinking…'}</div>
                    )}
                    {streaming && m.id.startsWith('tmp-a') && m.content && status && <div className="mt-2 text-[11px] text-muted-foreground">{status}</div>}
                    {!m.id.startsWith('tmp') && (
                      <>
                        <AssistantMeta m={m} />
                        {m.rewritten_query && <div className="mt-1 text-[11px] text-muted-foreground">Follow-up rewritten for search: “{m.rewritten_query}”</div>}
                        <div className="mt-2 flex flex-wrap items-center gap-0.5">
                          <CopyButton text={m.content} />
                          <Tooltip content="Helpful"><Button variant="ghost" size="icon-sm" aria-label="Helpful" aria-pressed={m.feedback === 'up'} onClick={() => setFeedback(m, 'up')}><ThumbsUp className={cn(m.feedback === 'up' && 'fill-current text-success')} /></Button></Tooltip>
                          <Tooltip content="Not helpful"><Button variant="ghost" size="icon-sm" aria-label="Not helpful" aria-pressed={m.feedback === 'down'} onClick={() => setFeedback(m, 'down')}><ThumbsDown className={cn(m.feedback === 'down' && 'fill-current text-danger')} /></Button></Tooltip>
                          <Tooltip content={m.bookmark_id ? 'Remove bookmark' : 'Bookmark'}><Button variant="ghost" size="icon-sm" aria-label="Bookmark" onClick={() => toggleBookmark(m)}>{m.bookmark_id ? <BookmarkCheck className="text-primary" /> : <Bookmark />}</Button></Tooltip>
                          {m.id === lastAssistantId && <Tooltip content="Regenerate"><Button variant="ghost" size="icon-sm" aria-label="Regenerate response" disabled={streaming || !kbId} onClick={() => send('', true)}><RefreshCw /></Button></Tooltip>}
                          {!!m.sources?.length && <Button variant="ghost" size="sm" onClick={() => { setSelectedMsg(m.id); setShowSources(true) }}>{m.sources.length} {m.sources.length === 1 ? 'source' : 'sources'}</Button>}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              ),
            )}
            {error && (
              <div role="alert" className="flex items-start gap-3 rounded-xl border border-danger/30 bg-danger/5 p-4 text-sm">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
                <div className="flex-1">{error}</div>
                {convId && <Button size="sm" variant="outline" onClick={() => send('', true)}>Retry</Button>}
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        <div className="shrink-0 border-t border-border bg-background/80 px-4 py-3">
          <form className="mx-auto max-w-3xl" onSubmit={(e) => { e.preventDefault(); void send(input) }}>
            <div className="flex items-end gap-2 rounded-2xl border border-input bg-card p-2 focus-within:ring-2 focus-within:ring-ring/50">
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (sendWithEnter && e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void send(input)
                  }
                }}
                rows={1}
                maxLength={2000}
                placeholder={kbId ? 'Ask a question about your documents…' : 'Select a knowledge base first'}
                aria-label="Message"
                className="max-h-40 min-h-10 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
                disabled={!kbId}
              />
              {streaming ? (
                <Button type="button" size="icon" variant="secondary" aria-label="Stop generating" onClick={stop}><Square className="fill-current" /></Button>
              ) : (
                <Button type="submit" size="icon" aria-label="Send" disabled={!input.trim() || !kbId}><Send /></Button>
              )}
            </div>
            <p className="mt-1.5 text-center text-[11px] text-muted-foreground">
              {ragCfg?.privacy_notice ?? 'Relevant passages are sent to Groq to generate answers.'} Always verify important answers against the cited sources.
            </p>
          </form>
        </div>
      </div>

      {showSources && (
        <div className={cn('w-80 shrink-0 border-l border-border bg-sidebar/60', !isWide && 'fixed inset-y-14 right-0 z-30 bg-sidebar shadow-xl')}>
          <SourcesPanel sources={selected?.sources ?? []} activeLabel={activeLabel} onClose={() => setShowSources(false)} />
        </div>
      )}
    </div>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Tooltip content="Copy">
      <Button variant="ghost" size="icon-sm" aria-label="Copy response" onClick={() => { void navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
        {copied ? <Check className="text-success" /> : <Copy />}
      </Button>
    </Tooltip>
  )
}

