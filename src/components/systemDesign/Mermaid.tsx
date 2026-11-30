import { useEffect, useRef, useState } from 'react'
import { Maximize2, X } from 'lucide-react'
import { useTheme, type Theme } from '../../hooks/useTheme'

// The library keeps global settings, so diagrams are drawn one at a time.
let queue: Promise<unknown> = Promise.resolve()
let counter = 0

const palettes = {
  light: {
    primaryColor: '#eef2ff', primaryBorderColor: '#6366f1', primaryTextColor: '#0f172a', lineColor: '#64748b',
    secondaryColor: '#ecfeff', tertiaryColor: '#f8fafc', background: '#ffffff', actorBkg: '#eef2ff', actorBorder: '#6366f1',
    sequenceNumberColor: '#ffffff', noteBkgColor: '#fef3c7', noteBorderColor: '#d97706', noteTextColor: '#0f172a', clusterBkg: '#f8fafc', clusterBorder: '#cbd5e1',
  },
  dark: {
    darkMode: true, primaryColor: '#1e1b4b', primaryBorderColor: '#818cf8', primaryTextColor: '#e2e8f0', lineColor: '#94a3b8',
    secondaryColor: '#083344', tertiaryColor: '#0f172a', background: '#020617', actorBkg: '#1e1b4b', actorBorder: '#818cf8',
    sequenceNumberColor: '#020617', noteBkgColor: '#451a03', noteBorderColor: '#d97706', noteTextColor: '#fef3c7', clusterBkg: '#0f172a', clusterBorder: '#334155',
    textColor: '#e2e8f0',
  },
}

function draw(source: string, theme: Theme) {
  const task = queue.then(async () => {
    const { default: mermaid } = await import('mermaid')
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'base',
      themeVariables: { ...palettes[theme], fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif', fontSize: '14px' },
      flowchart: { useMaxWidth: false, curve: 'basis' },
      sequence: { useMaxWidth: false, mirrorActors: false, wrap: true, showSequenceNumbers: true },
      class: { useMaxWidth: false },
      state: { useMaxWidth: false },
    })
    return mermaid.render(`sd-diagram-${(counter += 1)}`, source)
  })
  queue = task.catch(() => undefined)
  return task
}

/** Sizes the drawing to the column, but never so small that its labels cannot be read; wide ones scroll. */
function fit(container: HTMLElement) {
  const svg = container.querySelector('svg')
  const natural = svg?.viewBox.baseVal.width
  if (!svg || !natural) return
  svg.style.width = '100%'
  svg.style.height = 'auto'
  svg.style.maxWidth = `${natural}px`
  // Phones scroll sideways too, but can take slightly smaller labels, so less is hidden.
  const [floor, scale] = window.innerWidth < 640 ? [440, 0.7] : [560, 0.74]
  svg.style.minWidth = `${Math.min(natural, Math.max(floor, natural * scale))}px`
}

export function Mermaid({ source }: { source: string }) {
  const { theme } = useTheme()
  const [drawing, setDrawing] = useState<{ svg: string; source: string } | null>(null)
  const [failed, setFailed] = useState(false)
  const inline = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    let active = true
    draw(source, theme)
      .then(({ svg }) => {
        if (!active) return
        setFailed(false)
        setDrawing({ svg, source })
      })
      .catch((error: unknown) => {
        console.error('Diagram failed to render', error)
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [source, theme])

  const svg = drawing?.source === source ? drawing.svg : null

  useEffect(() => {
    if (inline.current) fit(inline.current)
  }, [svg])

  useEffect(() => {
    if (expanded) dialog.current?.showModal()
  }, [expanded])

  if (failed) {
    return (
      <figure className="sd-diagram">
        <figcaption>This diagram could not be drawn. Here is its source.</figcaption>
        <pre>{source}</pre>
      </figure>
    )
  }

  return (
    <figure className="sd-diagram" data-ready={svg ? 'true' : 'false'}>
      {svg ? (
        <>
          <button type="button" className="sd-expand" onClick={() => setExpanded(true)}>
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" /> Enlarge diagram
          </button>
          <div ref={inline} className="sd-canvas" dangerouslySetInnerHTML={{ __html: svg }} />
          <p className="sd-swipe">Swipe sideways to see the whole diagram.</p>
        </>
      ) : (
        <p className="sd-loading">Drawing diagram…</p>
      )}
      {expanded && svg ? (
        <dialog ref={dialog} className="sd-dialog" onClose={() => setExpanded(false)} aria-label="Enlarged diagram">
          <button type="button" className="sd-expand" onClick={() => dialog.current?.close()}>
            <X className="h-3.5 w-3.5" aria-hidden="true" /> Close
          </button>
          {/* The enlarged copy is drawn at full size and scrolls. */}
          <div className="sd-canvas sd-canvas-large" dangerouslySetInnerHTML={{ __html: svg }} />
        </dialog>
      ) : null}
    </figure>
  )
}
