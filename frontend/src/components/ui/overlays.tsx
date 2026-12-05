import * as AlertDialogPrimitive from '@radix-ui/react-alert-dialog'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu'
import * as PopoverPrimitive from '@radix-ui/react-popover'
import * as SelectPrimitive from '@radix-ui/react-select'
import { Check, ChevronDown, X } from 'lucide-react'
import * as React from 'react'
import { create } from 'zustand'
import { cn } from '@/utils'
import { Button, buttonVariants } from './button'
import { Input } from './primitives'

/* ---------------- Dialog ---------------- */
export const Dialog = DialogPrimitive.Root

export function DialogContent({
  className,
  children,
  title,
  description,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { title: string; description?: string }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
      <DialogPrimitive.Content
        className={cn(
          'fixed left-1/2 top-1/2 z-50 grid max-h-[90vh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-xl border border-border bg-card p-6 shadow-2xl focus:outline-none',
          className,
        )}
        {...props}
      >
        <div className="space-y-1 pr-6">
          <DialogPrimitive.Title className="text-base font-semibold">{title}</DialogPrimitive.Title>
          {description ? (
            <DialogPrimitive.Description className="text-sm text-muted-foreground">{description}</DialogPrimitive.Description>
          ) : (
            <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
          )}
        </div>
        {children}
        <DialogPrimitive.Close className="absolute right-4 top-4 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Close">
          <X className="size-4" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)} {...props} />
}

/* ---------------- Confirm dialog (promise based, global) ---------------- */
interface ConfirmOptions {
  title: string
  description?: React.ReactNode
  confirmText?: string
  destructive?: boolean
  /** require the user to type this text to confirm */
  typeToConfirm?: string
}
interface ConfirmState {
  open: boolean
  opts: ConfirmOptions | null
  resolve: ((v: boolean) => void) | null
  ask: (o: ConfirmOptions) => Promise<boolean>
  close: (v: boolean) => void
}
const useConfirmStore = create<ConfirmState>((set, get) => ({
  open: false,
  opts: null,
  resolve: null,
  ask: (opts) => new Promise<boolean>((resolve) => set({ open: true, opts, resolve })),
  close: (v) => {
    get().resolve?.(v)
    set({ open: false, resolve: null })
  },
}))
export const confirmDialog = (o: ConfirmOptions) => useConfirmStore.getState().ask(o)

export function ConfirmDialogHost() {
  const { open, opts, close } = useConfirmStore()
  const [typed, setTyped] = React.useState('')
  React.useEffect(() => setTyped(''), [open])
  const blocked = !!opts?.typeToConfirm && typed !== opts.typeToConfirm
  return (
    <AlertDialogPrimitive.Root open={open} onOpenChange={(o) => !o && close(false)}>
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60" />
        <AlertDialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-xl border border-border bg-card p-6 shadow-2xl">
          <AlertDialogPrimitive.Title className="text-base font-semibold">{opts?.title}</AlertDialogPrimitive.Title>
          <AlertDialogPrimitive.Description asChild>
            <div className="text-sm text-muted-foreground">{opts?.description}</div>
          </AlertDialogPrimitive.Description>
          {opts?.typeToConfirm && (
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">
                Type <span className="font-mono font-semibold text-foreground">{opts.typeToConfirm}</span> to confirm
              </p>
              <Input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Confirmation text" autoFocus />
            </div>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <AlertDialogPrimitive.Cancel className={buttonVariants({ variant: 'outline' })}>Cancel</AlertDialogPrimitive.Cancel>
            <AlertDialogPrimitive.Action
              disabled={blocked}
              onClick={(e) => {
                if (blocked) e.preventDefault()
                else close(true)
              }}
              className={buttonVariants({ variant: opts?.destructive ? 'destructive' : 'default' })}
            >
              {opts?.confirmText || 'Confirm'}
            </AlertDialogPrimitive.Action>
          </div>
        </AlertDialogPrimitive.Content>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  )
}

/* ---------------- Dropdown menu ---------------- */
export const DropdownMenu = DropdownPrimitive.Root
export const DropdownMenuTrigger = DropdownPrimitive.Trigger
export function DropdownMenuContent({ className, align = 'end', ...props }: React.ComponentPropsWithoutRef<typeof DropdownPrimitive.Content>) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content
        align={align}
        sideOffset={6}
        className={cn('z-50 min-w-44 overflow-hidden rounded-lg border border-border bg-popover p-1 text-sm shadow-xl', className)}
        {...props}
      />
    </DropdownPrimitive.Portal>
  )
}
export function DropdownMenuItem({ className, destructive, ...props }: React.ComponentPropsWithoutRef<typeof DropdownPrimitive.Item> & { destructive?: boolean }) {
  return (
    <DropdownPrimitive.Item
      className={cn(
        'flex cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-4',
        destructive && 'text-danger data-[highlighted]:bg-danger/10',
        className,
      )}
      {...props}
    />
  )
}
export function DropdownMenuLabel({ className, ...props }: React.ComponentPropsWithoutRef<typeof DropdownPrimitive.Label>) {
  return <DropdownPrimitive.Label className={cn('px-2 py-1.5 text-xs text-muted-foreground', className)} {...props} />
}
export function DropdownMenuSeparator() {
  return <DropdownPrimitive.Separator className="-mx-1 my-1 h-px bg-border" />
}

/* ---------------- Select ---------------- */
export interface SelectOption {
  value: string
  label: React.ReactNode
  disabled?: boolean
}
export function Select({
  value,
  onValueChange,
  options,
  placeholder = 'Select…',
  className,
  ariaLabel,
  disabled,
}: {
  value?: string
  onValueChange: (v: string) => void
  options: SelectOption[]
  placeholder?: string
  className?: string
  ariaLabel?: string
  disabled?: boolean
}) {
  return (
    <SelectPrimitive.Root value={value ?? ''} onValueChange={(v) => v && onValueChange(v)} disabled={disabled}>
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          'flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-input bg-background/60 px-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50 data-[placeholder]:text-muted-foreground cursor-pointer',
          className,
        )}
      >
        <span className="truncate">
          <SelectPrimitive.Value placeholder={placeholder} />
        </span>
        <SelectPrimitive.Icon>
          <ChevronDown className="size-4 opacity-60" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" sideOffset={4} className="z-50 max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg border border-border bg-popover shadow-xl">
          <SelectPrimitive.Viewport className="p-1">
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                className="relative flex cursor-pointer select-none items-center rounded-md py-1.5 pl-7 pr-2 text-sm outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-50"
              >
                <SelectPrimitive.ItemIndicator className="absolute left-2">
                  <Check className="size-3.5" />
                </SelectPrimitive.ItemIndicator>
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}

/* ---------------- Popover ---------------- */
export const Popover = PopoverPrimitive.Root
export const PopoverTrigger = PopoverPrimitive.Trigger
export function PopoverContent({ className, align = 'end', ...props }: React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={6}
        className={cn('z-50 w-80 rounded-xl border border-border bg-popover p-0 shadow-xl focus:outline-none', className)}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}

export { Button }
