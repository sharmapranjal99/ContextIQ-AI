import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/overlays'
import { FieldError, Input, Label, Textarea } from '@/components/ui/primitives'
import { api, getErrorMessage } from '@/services/api'
import type { KnowledgeBase } from '@/types'

const schema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120, 'At most 120 characters'),
  description: z.string().max(1000, 'At most 1000 characters'),
})
type Values = z.infer<typeof schema>

export function KBFormDialog({ open, onOpenChange, kb, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; kb?: KnowledgeBase | null; onSaved?: (kb: KnowledgeBase) => void }) {
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '', description: '' } })
  useEffect(() => {
    if (open) reset({ name: kb?.name ?? '', description: kb?.description ?? '' })
  }, [open, kb, reset])

  const onSubmit = async (v: Values) => {
    try {
      const { data } = kb ? await api.patch<KnowledgeBase>(`/knowledge-bases/${kb.id}`, v) : await api.post<KnowledgeBase>('/knowledge-bases', v)
      toast.success(kb ? 'Knowledge base updated' : 'Knowledge base created')
      onOpenChange(false)
      onSaved?.(data)
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={kb ? 'Edit knowledge base' : 'Create knowledge base'} description="A knowledge base is an isolated collection of documents you can chat with and search.">
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="kb-name">Name</Label>
            <Input id="kb-name" placeholder="e.g. Database Management Systems" aria-invalid={!!errors.name} autoFocus {...register('name')} />
            <FieldError message={errors.name?.message} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="kb-desc">Description <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Textarea id="kb-desc" rows={3} placeholder="What is in this knowledge base?" aria-invalid={!!errors.description} {...register('description')} />
            <FieldError message={errors.description?.message} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" loading={isSubmitting}>{kb ? 'Save changes' : 'Create'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
