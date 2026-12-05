import { Download, Monitor, Moon, Save, Settings as SettingsIcon, Sun } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ErrorState, KBSelect, PageHeader } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/overlays'
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Label, Skeleton, Slider, Switch } from '@/components/ui/primitives'
import { useApi, useDocumentTitle } from '@/hooks'
import { api, downloadFile, getErrorMessage } from '@/services/api'
import { useUI } from '@/store/ui'
import type { ModelInfo, RetrievalMode, UserSettings } from '@/types'
import { cn } from '@/utils'

function Row({ label, description, children, htmlFor }: { label: string; description?: string; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div><Label htmlFor={htmlFor}>{label}</Label>{description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}</div>
      <div className="sm:w-64 sm:shrink-0 sm:text-right">{children}</div>
    </div>
  )
}

export default function Settings() {
  useDocumentTitle('Settings')
  const { data, loading, error, refetch } = useApi<UserSettings>('/settings')
  const { data: models } = useApi<{ models: ModelInfo[]; default: string }>('/rag/models')
  const setTheme = useUI((s) => s.setTheme)
  const [s, setS] = useState<UserSettings | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (data) setS(data) }, [data])
  if (error) return <ErrorState message={error} onRetry={() => void refetch()} />
  if (loading || !s) return <Skeleton className="h-96" />
  const set = <K extends keyof UserSettings>(k: K, v: UserSettings[K]) => setS({ ...s, [k]: v })
  const save = async () => {
    setSaving(true)
    try { const { data } = await api.put<UserSettings>('/settings', s); setS(data); setTheme(data.theme); toast.success('Settings saved') } catch (e) { toast.error(getErrorMessage(e)) } finally { setSaving(false) }
  }
  return (
    <div className="space-y-6">
      <PageHeader title="Settings" icon={SettingsIcon} description="Preferences are stored in your account (MongoDB) and apply on every device." actions={<Button onClick={save} loading={saving}><Save /> Save settings</Button>} />
      <Card>
        <CardHeader><CardTitle>Appearance</CardTitle></CardHeader>
        <CardContent>
          <div className="grid grid-cols-3 gap-2 sm:max-w-md">
            {([['dark', Moon, 'Dark'], ['light', Sun, 'Light'], ['system', Monitor, 'System']] as const).map(([v, Icon, l]) => (
              <button key={v} onClick={() => { set('theme', v); setTheme(v) }} aria-pressed={s.theme === v} className={cn('flex flex-col items-center gap-2 rounded-lg border p-3 text-sm cursor-pointer', s.theme === v ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent')}>
                <Icon className="size-5" />{l}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>AI & retrieval defaults</CardTitle><CardDescription>Used by AI Chat for new conversations.</CardDescription></CardHeader>
        <CardContent className="divide-y divide-border/60">
          <Row label="Default knowledge base"><KBSelect allowAll value={s.default_knowledge_base_id ?? 'all'} onChange={(v) => set('default_knowledge_base_id', v === 'all' ? null : v)} /></Row>
          <Row label="Default Groq model" description="Only free-tier models from the configured allowlist.">
            <Select value={s.default_model ?? models?.default} onValueChange={(v) => set('default_model', v)} options={(models?.models ?? []).map((m) => ({ value: m.id, label: m.id }))} />
          </Row>
          <Row label="Default retrieval mode"><Select value={s.default_retrieval_mode} onValueChange={(v) => set('default_retrieval_mode', v as RetrievalMode)} options={[{ value: 'hybrid', label: 'Hybrid' }, { value: 'semantic', label: 'Semantic' }, { value: 'keyword', label: 'Keyword' }]} /></Row>
          <Row label={`Default Top K: ${s.default_top_k}`}><Slider label="Top K" min={1} max={20} step={1} value={[s.default_top_k]} onValueChange={([v]) => set('default_top_k', v!)} /></Row>
          <Row label={`Default similarity threshold: ${s.default_threshold.toFixed(2)}`}><Slider label="Threshold" min={0} max={0.9} step={0.05} value={[s.default_threshold]} onValueChange={([v]) => set('default_threshold', v!)} /></Row>
          <Row label={`Default temperature: ${s.default_temperature.toFixed(1)}`}><Slider label="Temperature" min={0} max={1.5} step={0.1} value={[s.default_temperature]} onValueChange={([v]) => set('default_temperature', v!)} /></Row>
        </CardContent>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Chat preferences</CardTitle></CardHeader>
          <CardContent className="divide-y divide-border/60">
            <Row label="Show sources panel" htmlFor="c1"><Switch id="c1" checked={s.chat.show_sources_panel} onCheckedChange={(v) => set('chat', { ...s.chat, show_sources_panel: v })} /></Row>
            <Row label="Rewrite follow-up questions" description="Uses a small Groq model to make follow-ups standalone." htmlFor="c2"><Switch id="c2" checked={s.chat.rewrite_follow_ups} onCheckedChange={(v) => set('chat', { ...s.chat, rewrite_follow_ups: v })} /></Row>
            <Row label="Send with Enter" description="Shift+Enter inserts a new line." htmlFor="c3"><Switch id="c3" checked={s.chat.send_with_enter} onCheckedChange={(v) => set('chat', { ...s.chat, send_with_enter: v })} /></Row>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Notifications</CardTitle></CardHeader>
          <CardContent className="divide-y divide-border/60">
            <Row label="Indexing results" htmlFor="n1"><Switch id="n1" checked={s.notifications.indexing} onCheckedChange={(v) => set('notifications', { ...s.notifications, indexing: v })} /></Row>
            <Row label="Evaluation runs" htmlFor="n2"><Switch id="n2" checked={s.notifications.evaluation} onCheckedChange={(v) => set('notifications', { ...s.notifications, evaluation: v })} /></Row>
            <Row label="Account & security" htmlFor="n3"><Switch id="n3" checked={s.notifications.account} onCheckedChange={(v) => set('notifications', { ...s.notifications, account: v })} /></Row>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader><CardTitle>Privacy & data</CardTitle><CardDescription>Questions and the most relevant retrieved passages are sent to Groq for answer generation. Embeddings and search run locally. API keys never leave the server.</CardDescription></CardHeader>
        <CardContent className="divide-y divide-border/60">
          <Row label="Store question text in analytics" description="When off, analytics keep metrics but not the question text." htmlFor="p1"><Switch id="p1" checked={s.privacy.store_query_text_in_analytics} onCheckedChange={(v) => set('privacy', { store_query_text_in_analytics: v })} /></Row>
          <Row label="Export my data" description="Download your account data as JSON."><Button variant="outline" onClick={() => void downloadFile('/profile/export', 'contextiq-data-export.json')}><Download /> Export</Button></Row>
        </CardContent>
      </Card>
    </div>
  )
}
