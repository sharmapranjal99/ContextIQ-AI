import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import type { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Checkbox, Label } from '@/components/ui/primitives'
import { FormField } from '@/features/auth/FormField'
import { loginSchema } from '@/features/auth/schemas'
import { useDocumentTitle } from '@/hooks'
import { AuthLayout } from '@/layouts/AuthLayout'
import { getErrorMessage } from '@/services/api'
import { useAuth } from '@/store/auth'

type Values = z.infer<typeof loginSchema>

export default function Login() {
  useDocumentTitle('Sign in')
  const login = useAuth((s) => s.login)
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { register, handleSubmit, setValue, watch, formState: { errors, isSubmitting } } = useForm<Values>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '', remember_me: false },
  })

  const onSubmit = async (v: Values) => {
    try {
      const user = await login(v.email, v.password, v.remember_me)
      toast.success(`Welcome back, ${user.full_name.split(' ')[0]}!`)
      const next = params.get('next')
      navigate(next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard', { replace: true })
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }

  return (
    <AuthLayout title="Sign in to ContextIQ AI" subtitle="Welcome back. Enter your credentials to continue." footer={<>Don't have an account? <Link to="/signup" className="font-medium text-primary hover:underline">Create one</Link></>}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <FormField label="Email" type="email" autoComplete="email" placeholder="you@example.com" error={errors.email?.message} {...register('email')} />
        <FormField label="Password" type="password" autoComplete="current-password" error={errors.password?.message} {...register('password')} />
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Checkbox id="remember" checked={watch('remember_me')} onCheckedChange={(c) => setValue('remember_me', c === true)} />
            <Label htmlFor="remember" className="text-sm font-normal text-muted-foreground">Remember me</Label>
          </div>
          <Link to="/forgot-password" className="text-sm font-medium text-primary hover:underline">Forgot password?</Link>
        </div>
        <Button type="submit" className="w-full" loading={isSubmitting}>Sign in</Button>
      </form>
    </AuthLayout>
  )
}
