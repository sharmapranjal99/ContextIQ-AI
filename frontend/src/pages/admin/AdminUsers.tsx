import { Ban, CheckCircle2, MoreVertical, ShieldCheck, ShieldOff, Users } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { EmptyState, ErrorState, LoadingRows, PageHeader, Pagination, SearchInput } from '@/components/common'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Select, confirmDialog } from '@/components/ui/overlays'
import { Badge, Card } from '@/components/ui/primitives'
import { useApi, useDebounce, useDocumentTitle } from '@/hooks'
import { api, getErrorMessage } from '@/services/api'
import { useAuth } from '@/store/auth'
import type { Page, User } from '@/types'
import { formatDate, timeAgo } from '@/utils'

type AdminUser = User & { document_count: number; query_count: number }

export default function AdminUsers() {
  useDocumentTitle('User Management')
  const me = useAuth((s) => s.user)
  const [q, setQ] = useState('')
  const [role, setRole] = useState('all')
  const [page, setPage] = useState(1)
  const dq = useDebounce(q)
  const { data, loading, error, refetch } = useApi<Page<AdminUser>>('/admin/users', { q: dq, role: role !== 'all' ? role : undefined, page, page_size: 15 })

  const update = async (u: AdminUser, patch: { is_active?: boolean; role?: string }, title: string, description: string) => {
    if (!(await confirmDialog({ title, description, destructive: patch.is_active === false, confirmText: 'Confirm', typeToConfirm: u.email }))) return
    try {
      await api.patch(`/admin/users/${u.id}`, { ...patch, confirm_email: u.email })
      toast.success('User updated')
      void refetch(true)
    } catch (e) { toast.error(getErrorMessage(e)) }
  }

  return (
    <>
      <PageHeader title="User Management" icon={Users} description="Enable or disable accounts and manage roles. Sensitive changes require typing the user's email." />
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1) }} placeholder="Search by name or email" className="sm:flex-1" />
        <Select className="sm:w-40" ariaLabel="Role" value={role} onValueChange={(v) => { setRole(v); setPage(1) }} options={[{ value: 'all', label: 'All roles' }, { value: 'user', label: 'Users' }, { value: 'admin', label: 'Admins' }]} />
      </div>
      {error && <ErrorState message={error} onRetry={() => void refetch()} />}
      {loading && !data && <LoadingRows />}
      {data && !data.items.length && <EmptyState icon={Users} title="No users found" />}
      {data && data.items.length > 0 && (
        <Card className="overflow-hidden">
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>{['User', 'Role', 'Status', 'Documents', 'Queries', 'Joined', 'Last sign-in', ''].map((h) => <th key={h} scope="col" className="px-3 py-2.5 font-medium">{h || <span className="sr-only">Actions</span>}</th>)}</tr>
              </thead>
              <tbody>
                {data.items.map((u) => (
                  <tr key={u.id} className="border-b border-border/60 last:border-0">
                    <td className="px-3 py-2.5"><div className="font-medium">{u.full_name}</div><div className="text-xs text-muted-foreground">{u.email}</div></td>
                    <td className="px-3 py-2.5"><Badge variant={u.role === 'admin' ? 'default' : 'secondary'}>{u.role}</Badge></td>
                    <td className="px-3 py-2.5">{u.is_active ? <Badge variant="success"><CheckCircle2 className="size-3" /> active</Badge> : <Badge variant="danger"><Ban className="size-3" /> disabled</Badge>}</td>
                    <td className="px-3 py-2.5 tabular-nums">{u.document_count}</td>
                    <td className="px-3 py-2.5 tabular-nums">{u.query_count}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{formatDate(u.created_at)}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{timeAgo(u.last_login_at)}</td>
                    <td className="px-3 py-2.5">
                      {u.id !== me?.id && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Actions for ${u.email}`}><MoreVertical /></Button></DropdownMenuTrigger>
                          <DropdownMenuContent>
                            {u.is_active
                              ? <DropdownMenuItem destructive onSelect={() => update(u, { is_active: false }, `Disable ${u.full_name}?`, 'The user is signed out everywhere and cannot sign in until re-enabled. Their data is kept.')}><Ban /> Disable account</DropdownMenuItem>
                              : <DropdownMenuItem onSelect={() => update(u, { is_active: true }, `Enable ${u.full_name}?`, 'The user will be able to sign in again.')}><CheckCircle2 /> Enable account</DropdownMenuItem>}
                            {u.role === 'admin'
                              ? <DropdownMenuItem onSelect={() => update(u, { role: 'user' }, 'Remove admin role?', 'The user loses access to the admin area.')}><ShieldOff /> Remove admin</DropdownMenuItem>
                              : <DropdownMenuItem onSelect={() => update(u, { role: 'admin' }, 'Make this user an admin?', 'Admins can manage users and view system metrics (not private content).')}><ShieldCheck /> Make admin</DropdownMenuItem>}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
    </>
  )
}
