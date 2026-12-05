import { z } from 'zod'

export const passwordRule = z
  .string()
  .min(8, 'At least 8 characters')
  .max(128, 'At most 128 characters')
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/\d/, 'Include at least one number')

export const loginSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
  remember_me: z.boolean(),
})

export const signupSchema = z
  .object({
    full_name: z.string().trim().min(2, 'Enter your full name').max(100),
    email: z.email('Enter a valid email address'),
    password: passwordRule,
    confirm_password: z.string(),
  })
  .refine((d) => d.password === d.confirm_password, { message: 'Passwords do not match', path: ['confirm_password'] })

export const forgotSchema = z.object({ email: z.email('Enter a valid email address') })

export const resetSchema = z
  .object({ password: passwordRule, confirm_password: z.string() })
  .refine((d) => d.password === d.confirm_password, { message: 'Passwords do not match', path: ['confirm_password'] })

export const changePasswordSchema = z
  .object({ current_password: z.string().min(1, 'Required'), new_password: passwordRule, confirm_password: z.string() })
  .refine((d) => d.new_password === d.confirm_password, { message: 'Passwords do not match', path: ['confirm_password'] })

export function passwordStrength(pw: string): { score: number; label: string } {
  let s = 0
  if (pw.length >= 8) s++
  if (pw.length >= 12) s++
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++
  if (/\d/.test(pw)) s++
  if (/[^A-Za-z0-9]/.test(pw)) s++
  const label = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong', 'Very strong'][s]!
  return { score: s, label }
}
