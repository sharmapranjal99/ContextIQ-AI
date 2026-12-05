import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import type { z } from 'zod'
import { Button } from '@/components/ui/button'
import { FormField } from '@/features/auth/FormField'
import { signupSchema } from '@/features/auth/schemas'
import { useDocumentTitle } from '@/hooks'
import { AuthLayout } from '@/layouts/AuthLayout'
import { getErrorMessage } from '@/services/api'
import { useAuth } from '@/store/auth'

type Values = z.infer<typeof signupSchema>

export default function Signup() {
  useDocumentTitle('Create account')
  const registerUser = useAuth((s) => s.register)
  const navigate = useNavigate()
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({
    resolver: zodResolver(signupSchema),
    defaultValues: { full_name: '', email: '', password: '', confirm_password: '' },
  })
  const onSubmit = async (v: Values) => {
    try {
      await registerUser(v)
      toast.success('Account created. Welcome to ContextIQ AI!')
      navigate('/dashboard', { replace: true })
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }
  return (
    <AuthLayout title="Create your account" subtitle="Free forever. Build your own grounded knowledge assistant." footer={<>Already have an account? <Link to="/login" className="font-medium text-primary hover:underline">Sign in</Link></>}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <FormField label="Full name" autoComplete="name" placeholder="Ada Lovelace" error={errors.full_name?.message} {...register('full_name')} />
        <FormField label="Email" type="email" autoComplete="email" placeholder="you@example.com" error={errors.email?.message} {...register('email')} />
        <FormField label="Password" type="password" autoComplete="new-password" showStrength hint="At least 8 characters with a letter and a number." error={errors.password?.message} {...register('password')} />
        <FormField label="Confirm password" type="password" autoComplete="new-password" error={errors.confirm_password?.message} {...register('confirm_password')} />
        <Button type="submit" className="w-full" loading={isSubmitting}>Create account</Button>
      </form>
    </AuthLayout>
  )
}
