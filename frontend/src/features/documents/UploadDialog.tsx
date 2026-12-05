import { CheckCircle2, FileUp, Loader2, Trash2, UploadCloud, XCircle } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { KBSelect } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/overlays'
import { Badge, Label, Progress } from '@/components/ui/primitives'
import { api, getErrorMessage } from '@/services/api'
import type { IndexingJob } from '@/types'
import { cn, formatBytes } from '@/utils'

const ACCEPT = ['.pdf', '.txt', '.docx', '.md', '.markdown', '.csv']
const MAX_MB = 20
const MAX_FILES = 10

interface UploadResult {
  file_name: string
  status: 'queued' | 'rejected' | 'duplicate'
  error?: string
  document_id?: string
  job_id?: string
}

export function UploadDialog({ open, onOpenChange, knowledgeBaseId, onUploaded }: { open: boolean; onOpenChange: (o: boolean) => void; knowledgeBaseId?: string; onUploaded?: () => void }) {
  const [kbId, setKbId] = useState<string | undefined>(knowledgeBaseId)
  const [files, setFiles] = useState<File[]>([])
  const [dragging, setDragging] = useState(false)
  const [uploadPct, setUploadPct] = useState<number | null>(null)
  const [results, setResults] = useState<UploadResult[] | null>(null)
  const [jobs, setJobs] = useState<Record<string, IndexingJob>>({})
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setFiles([])
      setResults(null)
      setJobs({})
      setUploadPct(null)
      setKbId(knowledgeBaseId)
    }
  }, [open, knowledgeBaseId])

  const addFiles = useCallback((list: FileList | File[]) => {
    const incoming = Array.from(list)
    const ok: File[] = []
    for (const f of incoming) {
      const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase()
      if (!ACCEPT.includes(ext)) toast.error(`${f.name}: unsupported type`)
      else if (f.size > MAX_MB * 1024 * 1024) toast.error(`${f.name}: larger than ${MAX_MB} MB`)
      else if (f.size === 0) toast.error(`${f.name}: file is empty`)
      else ok.push(f)
    }
    setFiles((prev) => {
      const merged = [...prev]
      for (const f of ok) if (!merged.some((m) => m.name === f.name && m.size === f.size)) merged.push(f)
      if (merged.length > MAX_FILES) toast.warning(`At most ${MAX_FILES} files per upload`)
      return merged.slice(0, MAX_FILES)
    })
  }, [])

  // Poll indexing job status for real progress.
  const pending = results?.filter((r) => r.job_id && !['completed', 'failed'].includes(jobs[r.job_id]?.status ?? '')) ?? []
  useEffect(() => {
    if (!pending.length) return
    const t = setInterval(async () => {
      const updates = await Promise.all(pending.map((r) => api.get<IndexingJob>(`/jobs/${r.job_id}`).then((x) => x.data).catch(() => null)))
      setJobs((prev) => {
        const next = { ...prev }
        updates.forEach((u, i) => {
          if (u) next[pending[i]!.job_id!] = u
        })
        return next
      })
    }, 1200)
    return () => clearInterval(t)
  }, [pending.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async () => {
    if (!kbId || !files.length) return
    const form = new FormData()
    form.append('knowledge_base_id', kbId)
    files.forEach((f) => form.append('files', f))
    setUploadPct(0)
    try {
      const { data } = await api.post<{ results: UploadResult[]; accepted: number; rejected: number }>('/documents/upload', form, {
        onUploadProgress: (e) => setUploadPct(e.total ? Math.round((e.loaded / e.total) * 100) : null),
      })
      setResults(data.results)
      if (data.accepted) toast.success(`${data.accepted} file(s) uploaded — indexing started`)
      if (data.rejected) toast.warning(`${data.rejected} file(s) were not accepted`)
      onUploaded?.()
    } catch (e) {
      toast.error(getErrorMessage(e))
      setUploadPct(null)
    }
  }

  const done = results && pending.length === 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Upload documents" description="PDF, DOCX, TXT, Markdown or CSV · up to 20 MB each · up to 10 files" className="max-w-xl">
        {!results ? (
          <>
            {!knowledgeBaseId && (
              <div className="space-y-1.5">
                <Label>Knowledge base</Label>
                <KBSelect value={kbId} onChange={setKbId} />
              </div>
            )}
            <div
              role="button"
              tabIndex={0}
              aria-label="Choose files or drag and drop"
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                addFiles(e.dataTransfer.files)
              }}
              className={cn('flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-border px-6 py-10 text-center transition-colors hover:border-primary/60 hover:bg-primary/5', dragging && 'border-primary bg-primary/10')}
            >
              <UploadCloud className="size-8 text-primary" />
              <p className="mt-3 text-sm font-medium">Drag & drop files here, or click to browse</p>
              <p className="mt-1 text-xs text-muted-foreground">{ACCEPT.join(' ')}</p>
              <input ref={inputRef} type="file" multiple accept={ACCEPT.join(',')} className="hidden" onChange={(e) => e.target.files && addFiles(e.target.files)} />
            </div>
            {files.length > 0 && (
              <ul className="max-h-48 space-y-1.5 overflow-y-auto">
                {files.map((f) => (
                  <li key={f.name + f.size} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                    <span className="flex min-w-0 items-center gap-2">
                      <FileUp className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{f.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(f.size)}</span>
                    </span>
                    <Button variant="ghost" size="icon-sm" aria-label={`Remove ${f.name}`} onClick={() => setFiles((s) => s.filter((x) => x !== f))} disabled={uploadPct != null}>
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {uploadPct != null && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-muted-foreground"><span>Uploading…</span><span>{uploadPct}%</span></div>
                <Progress value={uploadPct} />
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button onClick={upload} disabled={!kbId || !files.length} loading={uploadPct != null}>
                Upload {files.length ? `${files.length} file${files.length > 1 ? 's' : ''}` : ''}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <ul className="space-y-2" aria-live="polite">
              {results.map((r) => {
                const job = r.job_id ? jobs[r.job_id] : undefined
                const failed = r.status !== 'queued' || job?.status === 'failed'
                const complete = job?.status === 'completed'
                return (
                  <li key={r.file_name} className="rounded-lg border border-border p-3">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="flex min-w-0 items-center gap-2">
                        {failed ? <XCircle className="size-4 shrink-0 text-danger" /> : complete ? <CheckCircle2 className="size-4 shrink-0 text-success" /> : <Loader2 className="size-4 shrink-0 animate-spin text-info" />}
                        <span className="truncate">{r.file_name}</span>
                      </span>
                      <Badge variant={failed ? 'danger' : complete ? 'success' : 'info'}>
                        {r.status === 'duplicate' ? 'Duplicate' : r.status === 'rejected' ? 'Rejected' : job ? (job.status === 'running' ? job.stage : job.status) : 'queued'}
                      </Badge>
                    </div>
                    {(r.error || job?.error) && <p className="mt-1.5 text-xs text-danger">{r.error || job?.error}</p>}
                    {r.status === 'queued' && !failed && !complete && <Progress value={job?.progress ?? 2} className="mt-2" />}
                  </li>
                )
              })}
            </ul>
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)} variant={done ? 'default' : 'outline'}>
                {done ? 'Done' : 'Close (indexing continues in background)'}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
