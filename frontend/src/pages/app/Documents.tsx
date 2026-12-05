import { FileText, Upload } from 'lucide-react'
import { useState } from 'react'
import { PageHeader } from '@/components/common'
import { Button } from '@/components/ui/button'
import { DocumentTable } from '@/features/documents/DocumentTable'
import { UploadDialog } from '@/features/documents/UploadDialog'
import { useDocumentTitle } from '@/hooks'

export default function Documents() {
  useDocumentTitle('Documents')
  const [open, setOpen] = useState(false)
  const [key, setKey] = useState(0)
  return (
    <>
      <PageHeader title="Documents" icon={FileText} description="All documents across your knowledge bases, with live indexing status." actions={<Button onClick={() => setOpen(true)}><Upload /> Upload documents</Button>} />
      <DocumentTable key={key} />
      <UploadDialog open={open} onOpenChange={setOpen} onUploaded={() => setKey((k) => k + 1)} />
    </>
  )
}
