import { isValidElement, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { highlight } from '../atlas/highlight'
import { Mermaid } from './Mermaid'
import { FlowDiagram } from './FlowDiagram'
import { slugify } from './markdown'

const textOf = (node: ReactNode): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return isValidElement<{ children?: ReactNode }>(node) ? textOf(node.props.children) : ''
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }
  const lang = /^(ts|tsx|js|jsx|typescript|javascript)$/.test(language) ? 'js' : 'plain'
  return (
    <div className="sd-code">
      <button type="button" onClick={() => void copy()} aria-label="Copy code">
        {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
      </button>
      <pre>
        {/* highlight() escapes the code before adding its colour spans. */}
        <code dangerouslySetInnerHTML={{ __html: highlight(code, lang) }} />
      </pre>
    </div>
  )
}

const components: Components = {
  pre({ children }) {
    const block = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : null
    const language = block?.className?.replace('language-', '') ?? ''
    const code = textOf(block?.children).replace(/\n$/, '')
    if (language === 'flow') return <FlowDiagram source={code} />
    return language === 'mermaid' ? <Mermaid source={code} /> : <CodeBlock code={code} language={language} />
  },
  h2: ({ children }) => <h2 id={slugify(textOf(children))}>{children}</h2>,
  table: ({ children }) => (
    <div className="sd-table">
      <table>{children}</table>
    </div>
  ),
}

export function Article({ markdown }: { markdown: string }) {
  return (
    <div className="sd-article">
      <Markdown remarkPlugins={[remarkGfm]} components={components}>
        {markdown}
      </Markdown>
    </div>
  )
}
