import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import type { z } from 'zod'
import { Button } from '@/components/ui/button'
import { FormField } from '@/features/auth/FormField'
import { resetSchema } from '@/features/auth/schemas'
import { useDocumentTitle } from '@/hooks'
import { AuthLayout } from '@/layouts/AuthLayout'
import { api, getErrorMessage } from '@/services/api'

type Values = z.infer<typeof resetSchema>

export default function ResetPassword() {
  useDocumentTitle('Choose a new password')
  const [params] = useSearchParams()
  const token = params.get('token') || ''
  const navigate = useNavigate()
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(resetSchema), defaultValues: { password: '', confirm_password: '' } })
  const onSubmit = async (v: Values) => {
    try {
      await api.post('/auth/reset-password', { token, ...v })
      toast.success('Password updated. Please sign in.')
      navigate('/login', { replace: true })
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }
  return (
    <AuthLayout title="Choose a new password" footer={<Link to="/login" className="font-medium text-primary hover:underline">Back to sign in</Link>}>
      {!token ? (
        <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm">This reset link is missing its token. Request a new link from the forgot password page.</p>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <FormField label="New password" type="password" autoComplete="new-password" showStrength error={errors.password?.message} {...register('password')} />
          <FormField label="Confirm new password" type="password" autoComplete="new-password" error={errors.confirm_password?.message} {...register('confirm_password')} />
          <Button type="submit" className="w-full" loading={isSubmitting}>Update password</Button>
        </form>
      )}
    </AuthLayout>
  )
}
