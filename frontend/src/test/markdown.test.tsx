import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Markdown } from '@/components/markdown/Markdown'

describe('Markdown renderer', () => {
  it('never renders raw HTML or scripts from model output', () => {
    const { container } = render(<Markdown content={'Hello <script>alert(1)</script><img src=x onerror=alert(1)> **bold**'} />)
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('strong')?.textContent).toBe('bold')
  })
  it('neutralises javascript: links', () => {
    const { container } = render(<Markdown content={'[click](javascript:alert(1))'} />)
    const a = container.querySelector('a')
    expect(a?.getAttribute('href') ?? '').not.toContain('javascript')
  })
  it('turns [S1] markers into clickable citations', () => {
    const onCite = vi.fn()
    render(<Markdown content={'Third normal form removes transitive dependencies [S1].'} onCite={onCite} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show source S1' }))
    expect(onCite).toHaveBeenCalledWith('S1')
  })
  it('renders code blocks with a copy button', () => {
    render(<Markdown content={'```python\nprint("hi")\n```'} />)
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument()
  })
})

describe('alternate citation markers', () => {
  it('makes 【S2†L1-L3】 clickable as S2', () => {
    const onCite = vi.fn()
    render(<Markdown content={'Range scans use B+ trees 【S2†L1-L3】.'} onCite={onCite} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show source S2' }))
    expect(onCite).toHaveBeenCalledWith('S2')
  })
})
