import { zodResolver } from '@hookform/resolvers/zod'
import { MailWarning, MailCheck } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import type { z } from 'zod'
import { Button } from '@/components/ui/button'
import { FormField } from '@/features/auth/FormField'
import { forgotSchema } from '@/features/auth/schemas'
import { useApi, useDocumentTitle } from '@/hooks'
import { AuthLayout } from '@/layouts/AuthLayout'
import { api, getErrorMessage } from '@/services/api'

type Values = z.infer<typeof forgotSchema>

export default function ForgotPassword() {
  useDocumentTitle('Forgot password')
  const { data: cfg } = useApi<{ password_reset_email_available: boolean }>('/auth/config')
  const [result, setResult] = useState<{ email_delivery: string; message: string } | null>(null)
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(forgotSchema), defaultValues: { email: '' } })
  const onSubmit = async (v: Values) => {
    try {
      const { data } = await api.post('/auth/forgot-password', v)
      setResult(data)
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }
  return (
    <AuthLayout title="Reset your password" subtitle="Enter your account email and we'll send a reset link." footer={<Link to="/login" className="font-medium text-primary hover:underline">Back to sign in</Link>}>
      {cfg && !cfg.password_reset_email_available && !result && (
        <div className="mb-5 flex gap-3 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">
          <MailWarning className="mt-0.5 size-4 shrink-0 text-warning" />
          <p>Email delivery is not configured on this server, so reset emails cannot be sent. Contact the administrator.</p>
        </div>
      )}
      {result ? (
        <div role="status" className={`flex gap-3 rounded-lg border p-4 text-sm ${result.email_delivery === 'smtp' ? 'border-success/30 bg-success/10' : 'border-warning/30 bg-warning/10'}`}>
          {result.email_delivery === 'smtp' ? <MailCheck className="mt-0.5 size-4 shrink-0 text-success" /> : <MailWarning className="mt-0.5 size-4 shrink-0 text-warning" />}
          <p>{result.message}</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <FormField label="Email" type="email" autoComplete="email" error={errors.email?.message} {...register('email')} />
          <Button type="submit" className="w-full" loading={isSubmitting}>Send reset link</Button>
        </form>
      )}
    </AuthLayout>
  )
}
