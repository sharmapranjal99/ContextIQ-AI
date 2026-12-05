import { zodResolver } from '@hookform/resolvers/zod'
import { Bookmark, Camera, Database, FileText, KeyRound, MessageSquare, Search, Trash2, User } from 'lucide-react'
import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import type { z } from 'zod'
import { PageHeader, StatCard } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/overlays'
import { Avatar, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from '@/components/ui/primitives'
import { FormField } from '@/features/auth/FormField'
import { changePasswordSchema } from '@/features/auth/schemas'
import { useAvatarUrl, useAvatarVersion } from '@/features/profile/useAvatar'
import { useApi, useDocumentTitle } from '@/hooks'
import { api, getErrorMessage } from '@/services/api'
import { useAuth } from '@/store/auth'
import type { User as UserT } from '@/types'
import { formatDate, formatDateTime } from '@/utils'

type PwValues = z.infer<typeof changePasswordSchema>

export default function Profile() {
  useDocumentTitle('Profile')
  const user = useAuth((s) => s.user)
  const setUser = useAuth((s) => s.setUser)
  const clear = useAuth((s) => s.clear)
  const navigate = useNavigate()
  const { data } = useApi<{ user: UserT; stats: Record<string, number> }>('/profile')
  const avatar = useAvatarUrl(user?.has_avatar)
  const bump = useAvatarVersion((s) => s.bump)
  const fileRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(user?.full_name ?? '')
  const [saving, setSaving] = useState(false)
  const [delOpen, setDelOpen] = useState(false)
  const [delPw, setDelPw] = useState('')
  const [delConfirm, setDelConfirm] = useState('')
  const [deleting, setDeleting] = useState(false)
  const pw = useForm<PwValues>({ resolver: zodResolver(changePasswordSchema), defaultValues: { current_password: '', new_password: '', confirm_password: '' } })

  const saveName = async () => {
    setSaving(true)
    try { const { data } = await api.patch<UserT>('/profile', { full_name: name }); setUser(data); toast.success('Profile updated') } catch (e) { toast.error(getErrorMessage(e)) } finally { setSaving(false) }
  }
  const uploadAvatar = async (f: File) => {
    const fd = new FormData(); fd.append('file', f)
    try { const { data } = await api.post<UserT>('/profile/avatar', fd); setUser(data); bump(); toast.success('Avatar updated') } catch (e) { toast.error(getErrorMessage(e)) }
  }
  const changePw = async (v: PwValues) => {
    try {
      await api.post('/profile/change-password', v)
      toast.success('Password changed. Please sign in again.')
      clear(); navigate('/login')
    } catch (e) { toast.error(getErrorMessage(e)) }
  }
  const deleteAccount = async () => {
    setDeleting(true)
    try {
      await api.delete('/profile', { data: { password: delPw, confirm: delConfirm } })
      toast.success('Your account and all data were deleted')
      clear(); navigate('/')
    } catch (e) { toast.error(getErrorMessage(e)) } finally { setDeleting(false) }
  }
  const s = data?.stats

  return (
    <div className="space-y-6">
      <PageHeader title="Profile" icon={User} description="Your account details and statistics." />
      <Card className="p-6">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
          <div className="relative">
            <Avatar src={avatar} name={user?.full_name} className="size-20 text-xl" />
            <button className="absolute -bottom-1 -right-1 rounded-full border border-border bg-card p-1.5 shadow hover:bg-accent cursor-pointer" aria-label="Change avatar" onClick={() => fileRef.current?.click()}><Camera className="size-3.5" /></button>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && uploadAvatar(e.target.files[0])} />
          </div>
          <div className="flex-1">
            <div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-semibold">{user?.full_name}</h2><Badge variant={user?.role === 'admin' ? 'default' : 'secondary'}>{user?.role}</Badge></div>
            <p className="text-sm text-muted-foreground">{user?.email}</p>
            <p className="mt-1 text-xs text-muted-foreground">Member since {formatDate(user?.created_at)} · last sign-in {formatDateTime(user?.last_login_at)}</p>
            {user?.has_avatar && <Button variant="link" size="sm" onClick={async () => { await api.delete('/profile/avatar'); setUser({ ...user, has_avatar: false }); bump() }}>Remove avatar</Button>}
          </div>
        </div>
      </Card>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="Knowledge bases" value={s?.knowledge_bases ?? '—'} icon={Database} loading={!s} />
        <StatCard label="Documents" value={s?.documents ?? '—'} icon={FileText} loading={!s} />
        <StatCard label="Conversations" value={s?.conversations ?? '—'} icon={MessageSquare} loading={!s} />
        <StatCard label="Queries" value={s?.queries ?? '—'} icon={Search} loading={!s} />
        <StatCard label="Bookmarks" value={s?.bookmarks ?? '—'} icon={Bookmark} loading={!s} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Edit profile</CardTitle><CardDescription>Email changes are not supported in this version.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="pf-name">Full name</Label><Input id="pf-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></div>
            <div className="space-y-1.5"><Label htmlFor="pf-email">Email</Label><Input id="pf-email" value={user?.email ?? ''} disabled /></div>
            <Button onClick={saveName} loading={saving} disabled={name.trim().length < 2 || name.trim() === user?.full_name}>Save changes</Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><KeyRound className="size-4" /> Change password</CardTitle><CardDescription>All other sessions will be signed out.</CardDescription></CardHeader>
          <CardContent>
            <form onSubmit={pw.handleSubmit(changePw)} className="space-y-3" noValidate>
              <FormField label="Current password" type="password" autoComplete="current-password" error={pw.formState.errors.current_password?.message} {...pw.register('current_password')} />
              <FormField label="New password" type="password" autoComplete="new-password" showStrength error={pw.formState.errors.new_password?.message} {...pw.register('new_password')} />
              <FormField label="Confirm new password" type="password" autoComplete="new-password" error={pw.formState.errors.confirm_password?.message} {...pw.register('confirm_password')} />
              <Button type="submit" loading={pw.formState.isSubmitting}>Update password</Button>
            </form>
          </CardContent>
        </Card>
      </div>
      <Card className="border-danger/40">
        <CardHeader><CardTitle className="text-danger">Delete account</CardTitle><CardDescription>Permanently deletes your account, knowledge bases, documents, vectors, conversations and analytics. This cannot be undone.</CardDescription></CardHeader>
        <CardContent><Button variant="destructive" onClick={() => setDelOpen(true)}><Trash2 /> Delete my account</Button></CardContent>
      </Card>
      <Dialog open={delOpen} onOpenChange={setDelOpen}>
        <DialogContent title="Delete your account?" description="All of your data will be permanently removed from MongoDB and the vector store.">
          <div className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="del-pw">Password</Label><Input id="del-pw" type="password" value={delPw} onChange={(e) => setDelPw(e.target.value)} autoComplete="current-password" /></div>
            <div className="space-y-1.5"><Label htmlFor="del-c">Type DELETE to confirm</Label><Input id="del-c" value={delConfirm} onChange={(e) => setDelConfirm(e.target.value)} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDelOpen(false)}>Cancel</Button>
            <Button variant="destructive" disabled={!delPw || delConfirm !== 'DELETE'} loading={deleting} onClick={deleteAccount}>Permanently delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
