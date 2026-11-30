import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'
import { guideId, systemDesignQuestions } from '../data/systemDesign'
import { Article } from '../components/systemDesign/Article'
import { headingsOf } from '../components/systemDesign/markdown'
import { useRevised } from '../components/systemDesign/useRevised'
import { levelStyle } from '../components/systemDesign/levelStyle'
import { Loader } from '../components/ui/Loader'
import { cn } from '../utils/cn'
import '../components/systemDesign/article.css'

/** One chunk per article, downloaded when it is opened. */
const articles = import.meta.glob<string>('../content/system-design/*.md', { query: '?raw', import: 'default' })

function useArticle(id: string) {
  const [loaded, setLoaded] = useState<{ id: string; markdown: string | null } | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    const load = articles[`../content/system-design/${id}.md`]
    load?.()
      .then((markdown) => active && setLoaded({ id, markdown }))
      .catch(() => active && setLoaded({ id, markdown: null }))
    return () => {
      active = false
    }
  }, [id, attempt])
  const current = loaded?.id === id ? loaded : null
  const retry = () => {
    setLoaded(null)
    setAttempt((value) => value + 1)
  }
  return { markdown: current?.markdown ?? null, failed: current !== null && current.markdown === null, retry }
}

export default function SystemDesignArticlePage() {
  const { questionId = '' } = useParams()
  const content = useRef<HTMLElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const { hash } = useLocation()
  const { markdown, failed, retry } = useArticle(questionId)
  const { revised, toggle } = useRevised()
  const headings = useMemo(() => (markdown ? headingsOf(markdown) : []), [markdown])

  const index = systemDesignQuestions.findIndex((item) => item.id === questionId)
  const question = systemDesignQuestions[index]

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [questionId])

  // The site header wraps onto more rows on narrower screens, and whatever sticks has to sit below it.
  useEffect(() => {
    const header = document.querySelector('header')
    if (!header) return
    const observer = new ResizeObserver(() => page.current?.style.setProperty('--sd-header', `${header.offsetHeight}px`))
    observer.observe(header)
    return () => observer.disconnect()
  }, [])

  // The text arrives after the page and the diagrams after the text, each pushing a linked section
  // further down. Stay on that section until the page settles or the reader takes over.
  useEffect(() => {
    const body = content.current
    if (!markdown || !hash || !body) return
    const follow = new ResizeObserver(() => document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'instant' }))
    follow.observe(body)
    const inputs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const
    const stop = () => follow.disconnect()
    inputs.forEach((name) => window.addEventListener(name, stop, { passive: true }))
    const timer = window.setTimeout(stop, 10_000)
    return () => {
      stop()
      window.clearTimeout(timer)
      inputs.forEach((name) => window.removeEventListener(name, stop))
    }
  }, [markdown, hash])

  if (!question && questionId !== guideId) return <Navigate to="/system-design" replace />

  const previous = index > 0 ? systemDesignQuestions[index - 1] : null
  const next = questionId === guideId ? systemDesignQuestions[0] : systemDesignQuestions[index + 1]
  const contents = (
    <ul className="space-y-1 text-sm">
      {headings.map((heading) => (
        <li key={heading.id}>
          <a href={`#${heading.id}`} className="block rounded-lg px-3 py-1.5 text-slate-400 hover:bg-slate-800/60 hover:text-white">
            {heading.title}
          </a>
        </li>
      ))}
    </ul>
  )

  return (
    <div ref={page} className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-8">
      <aside className="hidden lg:block">
        <nav aria-label="On this page" className="sticky top-[calc(var(--sd-header,79px)+1rem)] max-h-[calc(100vh-var(--sd-header,79px)-2rem)] overflow-y-auto">
          <Link to="/system-design" className="mb-3 flex items-center gap-2 px-3 text-sm font-semibold text-indigo-400">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All questions
          </Link>
          {contents}
        </nav>
      </aside>

      <article ref={content} className="min-w-0">
        <Link to="/system-design" className="flex items-center gap-2 text-sm font-semibold text-indigo-400 lg:hidden">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All questions
        </Link>
        <header className="mt-4 lg:mt-0">
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-indigo-400">
            {question ? `Question ${index + 1} of ${systemDesignQuestions.length}` : 'Start here'}
          </p>
          <h1 className="mt-2 text-3xl font-semibold text-white">{question?.title ?? 'How to answer a frontend system design question'}</h1>
          {question ? (
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
              <span className={cn('rounded-full border px-2.5 py-0.5 text-xs font-semibold', levelStyle[question.level])}>{question.level}</span>
              <button
                type="button"
                aria-pressed={revised.has(question.id)}
                onClick={() => toggle(question.id)}
                className={cn('flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition', revised.has(question.id) ? 'border-emerald-500/40 text-emerald-400' : 'border-slate-800 text-slate-400 hover:text-white')}
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" /> {revised.has(question.id) ? 'Revised' : 'Mark revised'}
              </button>
            </div>
          ) : null}
        </header>

        {headings.length ? (
          <details className="mt-4 rounded-2xl border border-slate-800 bg-slate-950/90 p-3 lg:hidden">
            <summary className="cursor-pointer px-3 text-sm font-semibold text-white">On this page</summary>
            <div className="mt-2">{contents}</div>
          </details>
        ) : null}

        {markdown ? (
          <Article key={questionId} markdown={markdown} />
        ) : failed ? (
          <p role="alert" className="mt-6 text-sm text-rose-300">
            This article could not be loaded.{' '}
            <button type="button" className="underline" onClick={retry}>
              Try again
            </button>
          </p>
        ) : (
          <Loader />
        )}

        <nav aria-label="More questions" className="mt-10 grid gap-3 sm:grid-cols-2">
          {previous ? (
            <Link to={`/system-design/${previous.id}`} className="rounded-2xl border border-slate-800 p-4 hover:border-indigo-500">
              <span className="flex items-center gap-1 text-xs text-slate-500">
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Previous
              </span>
              <span className="mt-1 block text-sm font-semibold text-white">{previous.title}</span>
            </Link>
          ) : (
            <span />
          )}
          {next ? (
            <Link to={`/system-design/${next.id}`} className="rounded-2xl border border-slate-800 p-4 text-right hover:border-indigo-500">
              <span className="flex items-center justify-end gap-1 text-xs text-slate-500">
                Next <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span className="mt-1 block text-sm font-semibold text-white">{next.title}</span>
            </Link>
          ) : null}
        </nav>
      </article>
    </div>
  )
}
