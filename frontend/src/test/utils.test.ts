import { describe, expect, it } from 'vitest'
import { loginSchema, passwordStrength, signupSchema } from '@/features/auth/schemas'
import { formatBytes, initials, ms, na, pct, score } from '@/utils'

describe('formatting helpers', () => {
  it('shows N/A instead of fake zeros for missing metrics', () => {
    expect(na(null)).toBe('N/A')
    expect(ms(undefined)).toBe('N/A')
    expect(score(null)).toBe('N/A')
    expect(pct(null)).toBe('N/A')
    expect(na(0)).toBe('0')
  })
  it('formats values', () => {
    expect(ms(1500)).toBe('1.50 s')
    expect(ms(42.4)).toBe('42 ms')
    expect(pct(0.5)).toBe('50.0%')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(initials('Ada Lovelace')).toBe('AL')
  })
})

describe('auth schemas', () => {
  it('validates signup', () => {
    expect(signupSchema.safeParse({ full_name: 'Ada', email: 'a@b.co', password: 'Passw0rd', confirm_password: 'Passw0rd' }).success).toBe(true)
    const mismatch = signupSchema.safeParse({ full_name: 'Ada', email: 'a@b.co', password: 'Passw0rd', confirm_password: 'Other123' })
    expect(mismatch.success).toBe(false)
    expect(signupSchema.safeParse({ full_name: 'Ada', email: 'bad', password: 'Passw0rd', confirm_password: 'Passw0rd' }).success).toBe(false)
    expect(signupSchema.safeParse({ full_name: 'Ada', email: 'a@b.co', password: 'letters', confirm_password: 'letters' }).success).toBe(false)
  })
  it('validates login', () => {
    expect(loginSchema.safeParse({ email: 'a@b.co', password: '', remember_me: false }).success).toBe(false)
  })
  it('scores password strength', () => {
    expect(passwordStrength('abc').score).toBeLessThan(passwordStrength('Str0ng!Passphrase').score)
  })
})
