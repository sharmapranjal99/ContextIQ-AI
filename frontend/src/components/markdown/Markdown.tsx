import { Check, Copy } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { cn } from '@/utils'

// Raw HTML is never rendered (react-markdown escapes it) and the HAST is sanitized
// before highlighting; only code language classes are allowed through.
const schema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [...(defaultSchema.attributes?.code || []), ['className', /^language-./]],
  },
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node && typeof node === 'object' && 'props' in node) return textOf((node as { props: { children?: ReactNode } }).props.children)
  return ''
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="group relative my-3 overflow-hidden rounded-lg border border-border bg-muted/60">
      <button
        type="button"
        aria-label="Copy code"
        onClick={() => {
          void navigator.clipboard.writeText(textOf(children))
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
        className="absolute right-2 top-2 rounded-md border border-border bg-card p-1 text-muted-foreground opacity-0 transition group-hover:opacity-100 focus:opacity-100"
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </button>
      <pre className="overflow-x-auto p-3 text-[12.5px] leading-relaxed">{children}</pre>
    </div>
  )
}

/** Render [S1]-style citation markers as clickable chips. */
function withCitations(children: ReactNode, onCite?: (label: string) => void): ReactNode {
  if (!onCite) return children
  const map = (node: ReactNode, k: number): ReactNode => {
    if (typeof node !== 'string') return node
    // [S1] plus the 【S1】 / 【S1†L1-L3】 style some models emit while streaming
    const parts = node.split(/(\[S\d+\]|【S\d+[^】]*】)/g)
    if (parts.length === 1) return node
    return parts.map((p, i) => {
      const m = /^(?:\[(S\d+)\]|【(S\d+)[^】]*】)$/.exec(p)
      if (!m) return p
      return (
        <button
          key={`${k}-${i}`}
          type="button"
          onClick={() => onCite((m[1] ?? m[2])!)}
          className="mx-0.5 inline-flex h-[18px] items-center rounded bg-primary/15 px-1.5 align-text-top text-[10.5px] font-semibold text-primary hover:bg-primary/25 dark:text-indigo-300"
          aria-label={`Show source ${m[1] ?? m[2]}`}
        >
          {m[1] ?? m[2]}
        </button>
      )
    })
  }
  return Array.isArray(children) ? children.map(map) : map(children, 0)
}

export function Markdown({ content, className, onCite }: { content: string; className?: string; onCite?: (label: string) => void }) {
  return (
    <div className={cn('prose-ciq', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, schema], [rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {children}
            </a>
          ),
          p: ({ children }) => <p>{withCitations(children, onCite)}</p>,
          li: ({ children }) => <li>{withCitations(children, onCite)}</li>,
          td: ({ children }) => <td>{withCitations(children, onCite)}</td>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
