import { afterEach, describe, expect, it, vi } from 'vitest'
import { streamRag } from '@/features/chat/stream'

function sseResponse(chunks: string[]) {
  const enc = new TextEncoder()
  const body = new ReadableStream({
    start(c) {
      chunks.forEach((x) => c.enqueue(enc.encode(x)))
      c.close()
    },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

describe('SSE stream reader', () => {
  afterEach(() => vi.restoreAllMocks())
  it('parses events split across network chunks', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(sseResponse([
      'event: conversation\ndata: {"conversation_id":"c1"}\n\nevent: tok',
      'en\ndata: {"text":"Hel"}\n\nevent: token\ndata: {"text":"lo"}\n\n',
      'event: done\ndata: {"id":"m1"}\n\n',
    ]))
    const events: [string, unknown][] = []
    await streamRag({ question: 'q' }, { onEvent: (e, d) => events.push([e, d]) }, new AbortController().signal)
    expect(events.map((e) => e[0])).toEqual(['conversation', 'token', 'token', 'done'])
    expect(events.filter((e) => e[0] === 'token').map((e) => (e[1] as { text: string }).text).join('')).toBe('Hello')
  })
  it('surfaces API error messages', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: { message: 'Knowledge base not found' } }), { status: 404 }))
    await expect(streamRag({}, { onEvent: () => {} }, new AbortController().signal)).rejects.toThrow('Knowledge base not found')
  })
})
