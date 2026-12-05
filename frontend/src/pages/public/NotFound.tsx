import { Compass } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Logo } from '@/components/brand/Logo'
import { Button } from '@/components/ui/button'
import { useDocumentTitle } from '@/hooks'

export default function NotFound() {
  useDocumentTitle('Page not found')
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-6 px-4 text-center">
      <Logo />
      <div className="rounded-2xl bg-primary/10 p-4 text-primary"><Compass className="size-8" /></div>
      <div>
        <p className="text-sm font-semibold text-primary">404</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Page not found</h1>
        <p className="mt-2 max-w-sm text-sm text-muted-foreground">The page you're looking for doesn't exist or has been moved.</p>
      </div>
      <div className="flex gap-2">
        <Button asChild><Link to="/dashboard">Go to dashboard</Link></Button>
        <Button asChild variant="outline"><Link to="/">Home</Link></Button>
      </div>
    </div>
  )
}
