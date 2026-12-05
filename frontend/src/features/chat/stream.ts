import { API_BASE, refreshSession, tokenStore } from '@/services/api'

export interface StreamHandlers {
  onEvent: (event: string, data: any) => void // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** POST + Server-Sent Events reader (EventSource cannot send POST bodies or auth headers). */
export async function streamRag(body: Record<string, unknown>, handlers: StreamHandlers, signal: AbortSignal, retried = false): Promise<void> {
  const res = await fetch(`${API_BASE}/rag/stream`, {
    method: 'POST',
    credentials: 'include',
    signal,
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${tokenStore.get() ?? ''}` },
    body: JSON.stringify(body),
  })
  if (res.status === 401 && !retried) {
    const s = await refreshSession()
    if (s) return streamRag(body, handlers, signal, true)
  }
  if (!res.ok || !res.body) {
    let message = `Request failed (${res.status})`
    try {
      const j = await res.json()
      message = j?.error?.message || message
    } catch {
      /* not json */
    }
    throw new Error(message)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let idx: number
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, idx)
      buffer = buffer.slice(idx + 2)
      let event = 'message'
      const data: string[] = []
      for (const line of raw.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
      }
      if (!data.length) continue
      try {
        handlers.onEvent(event, JSON.parse(data.join('\n')))
      } catch {
        handlers.onEvent(event, data.join('\n'))
      }
    }
  }
}
