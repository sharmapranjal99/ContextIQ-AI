import { ShieldAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Logo } from '@/components/brand/Logo'
import { Button } from '@/components/ui/button'
import { useDocumentTitle } from '@/hooks'

export default function Unauthorized() {
  useDocumentTitle('Access denied')
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-6 px-4 text-center">
      <Logo />
      <div className="rounded-2xl bg-danger/10 p-4 text-danger"><ShieldAlert className="size-8" /></div>
      <div>
        <p className="text-sm font-semibold text-danger">403</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">You don't have access to this page</h1>
        <p className="mt-2 max-w-sm text-sm text-muted-foreground">This area requires administrator privileges. If you think this is a mistake, contact your administrator.</p>
      </div>
      <Button asChild><Link to="/dashboard">Back to dashboard</Link></Button>
    </div>
  )
}
