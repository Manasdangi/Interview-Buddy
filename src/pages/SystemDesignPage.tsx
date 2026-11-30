import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, Check, Search } from 'lucide-react'
import { guideId, systemDesignQuestions } from '../data/systemDesign'
import { useRevised } from '../components/systemDesign/useRevised'
import { levelStyle } from '../components/systemDesign/levelStyle'
import { cn } from '../utils/cn'

const levels = ['All', 'Beginner', 'Intermediate', 'Advanced'] as const

export default function SystemDesignPage() {
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState<(typeof levels)[number]>('All')
  const { revised } = useRevised()
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = systemDesignQuestions.filter((item) => {
    const text = `${item.title} ${item.summary} ${item.tags.join(' ')}`.toLowerCase()
    return (level === 'All' || item.level === level) && words.every((word) => text.includes(word))
  })
  const done = systemDesignQuestions.filter((item) => revised.has(item.id)).length

  return (
    <div className="space-y-6">
      <header className="max-w-3xl">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-indigo-400">Frontend system design</p>
        <h1 className="mt-2 text-3xl font-semibold text-white">Top {systemDesignQuestions.length} frontend system design questions</h1>
        <p className="mt-3 text-slate-400">
          Every question is worked through the way an interview runs: clarifying questions, requirements, high-level design, low-level design,
          data model, APIs, a key flow, deep dives, trade-offs and follow-ups, with diagrams throughout. Each one opens with the whole flow on a single numbered diagram.
        </p>
      </header>

      <Link
        to={`/system-design/${guideId}`}
        className="flex items-start gap-4 rounded-[1.5rem] border border-indigo-500/40 bg-indigo-500/5 p-5 shadow-soft transition hover:border-indigo-400"
      >
        <BookOpen className="mt-1 h-6 w-6 shrink-0 text-indigo-400" aria-hidden="true" />
        <span>
          <span className="block text-lg font-semibold text-white">Start here: how to answer a frontend system design question</span>
          <span className="mt-1 block text-sm text-slate-400">A 45-minute plan, HLD vs LLD, the building blocks and the mistakes to avoid.</span>
        </span>
      </Link>

      <div className="flex flex-wrap items-center gap-3">
        <label className="relative min-w-[16rem] flex-1">
          <span className="sr-only">Search questions</span>
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search: feed, websocket, offline…"
            className="w-full rounded-2xl border border-slate-800 bg-slate-950/90 py-3 pl-11 pr-4 text-sm text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
        </label>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by level">
          {levels.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={level === item}
              onClick={() => setLevel(item)}
              className={cn('rounded-full border px-4 py-2 text-sm font-medium transition', level === item ? 'border-primary bg-primary text-pure' : 'border-slate-800 text-slate-400 hover:text-white')}
            >
              {item}
            </button>
          ))}
        </div>
        <p className="text-sm text-slate-500">
          {done} of {systemDesignQuestions.length} revised
        </p>
      </div>

      {shown.length ? (
        <ol className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((item) => (
            <li key={item.id}>
              <Link
                to={`/system-design/${item.id}`}
                className="flex h-full flex-col rounded-[1.5rem] border border-slate-800 bg-slate-950/90 p-5 shadow-soft transition hover:-translate-y-0.5 hover:border-indigo-500"
              >
                <span className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">#{systemDesignQuestions.indexOf(item) + 1}</span>
                  <span className="flex items-center gap-2">
                    {revised.has(item.id) ? (
                      <span className="flex items-center gap-1 text-emerald-400">
                        <Check className="h-3.5 w-3.5" aria-hidden="true" /> Revised
                      </span>
                    ) : null}
                    <span className={cn('rounded-full border px-2.5 py-0.5 font-semibold', levelStyle[item.level])}>{item.level}</span>
                  </span>
                </span>
                <span className="mt-3 text-lg font-semibold text-white">{item.title}</span>
                <span className="mt-2 flex-1 text-sm text-slate-400">{item.summary}</span>
                <span className="mt-4 flex flex-wrap gap-1.5">
                  {item.tags.map((tag) => (
                    <span key={tag} className="rounded-full bg-slate-900 px-2.5 py-1 text-xs text-slate-400">
                      {tag}
                    </span>
                  ))}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-slate-400">No question matches that search.</p>
      )}
    </div>
  )
}
