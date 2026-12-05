import { Eye, EyeOff } from 'lucide-react'
import { forwardRef, useId, useState, type InputHTMLAttributes } from 'react'
import { FieldError, Input, Label } from '@/components/ui/primitives'
import { cn } from '@/utils'
import { passwordStrength } from './schemas'

interface Props extends InputHTMLAttributes<HTMLInputElement> {
  label: string
  error?: string
  showStrength?: boolean
  hint?: string
}

/** Accessible field: label, aria-invalid, aria-describedby error and optional password reveal. */
export const FormField = forwardRef<HTMLInputElement, Props>(({ label, error, type, showStrength, hint, ...props }, ref) => {
  const id = useId()
  const [reveal, setReveal] = useState(false)
  const [value, setValue] = useState('')
  const isPassword = type === 'password'
  const strength = passwordStrength(value)
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          ref={ref}
          id={id}
          type={isPassword && reveal ? 'text' : type}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
          className={cn(isPassword && 'pr-9')}
          {...props}
          onChange={(e) => {
            setValue(e.target.value)
            props.onChange?.(e)
          }}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setReveal((r) => !r)}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            aria-label={reveal ? 'Hide password' : 'Show password'}
          >
            {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        )}
      </div>
      {showStrength && value && (
        <div className="flex items-center gap-2" aria-live="polite">
          <div className="flex flex-1 gap-1">
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} className={cn('h-1 flex-1 rounded-full', i < strength.score ? (strength.score >= 4 ? 'bg-success' : strength.score >= 3 ? 'bg-warning' : 'bg-danger') : 'bg-muted')} />
            ))}
          </div>
          <span className="text-[11px] text-muted-foreground">{strength.label}</span>
        </div>
      )}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      <FieldError id={`${id}-err`} message={error} />
    </div>
  )
})
FormField.displayName = 'FormField'
