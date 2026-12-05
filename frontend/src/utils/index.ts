import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatBytes(bytes?: number | null) {
  if (bytes == null) return '—'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`
}

export function formatDate(iso?: string | null, opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }) {
  if (!iso) return '—'
  return new Intl.DateTimeFormat(undefined, opts).format(new Date(iso))
}

export function formatDateTime(iso?: string | null) {
  return formatDate(iso, { dateStyle: 'medium', timeStyle: 'short' })
}

export function timeAgo(iso?: string | null) {
  if (!iso) return '—'
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 45) return 'just now'
  const table: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, 'second'], [60, 'minute'], [24, 'hour'], [7, 'day'], [4.35, 'week'], [12, 'month'], [Infinity, 'year'],
  ]
  let v = s
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  for (const [div, unit] of table) {
    if (Math.abs(v) < div) return rtf.format(-Math.round(v), unit)
    v /= div
  }
  return formatDate(iso)
}

/** Format a metric that may have no observations: never show a fake 0. */
export function na(v: number | null | undefined, fmt: (n: number) => string = (n) => n.toLocaleString()) {
  return v == null || Number.isNaN(v) ? 'N/A' : fmt(v)
}

export const ms = (v?: number | null) => na(v, (n) => (n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${Math.round(n)} ms`))
export const score = (v?: number | null, digits = 3) => na(v, (n) => n.toFixed(digits))
export const pct = (v?: number | null) => na(v, (n) => `${(n * 100).toFixed(1)}%`)

export function initials(name?: string) {
  return (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('')
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const FILE_TYPE_LABEL: Record<string, string> = {
  pdf: 'PDF', txt: 'TXT', docx: 'DOCX', markdown: 'Markdown', csv: 'CSV',
}
