import { useRef, useState, type DragEvent } from 'react'
import { AlertTriangle, Briefcase, CheckCircle2, Clock, Copy, FileText, Link2, RotateCcw, Type, Upload, X } from 'lucide-react'
import { maxLinkedInTextLength, type LinkedInReview, type LinkedInSource } from '../../shared/linkedinReview'
import { maxResumeBytes, resumeExperienceLevels, resumeRoles } from '../../shared/resumeReview'
import { fileToBase64 } from '../services/resumeApi'
import { requestLinkedInReview } from '../services/linkedinApi'
import { cn } from '../utils/cn'
import ScanLoader from '../components/resume/ScanLoader'
import { ScoreRing, Select } from '../components/resume/reportUi'
import { band, card, priorityStyle } from '../components/resume/reportStyles'

const modes: Array<{ key: LinkedInSource; label: string; icon: typeof FileText }> = [
  { key: 'pdf', label: 'Upload PDF', icon: FileText },
  { key: 'url', label: 'Profile link', icon: Link2 },
  { key: 'text', label: 'Paste text', icon: Type },
]

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true)
          window.setTimeout(() => setDone(false), 1500)
        })
      }}
      className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 px-3 py-1 text-xs font-medium text-slate-300 transition hover:text-white"
    >
      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
      {done ? 'Copied' : label}
    </button>
  )
}

function Report({ review, onReset }: { review: LinkedInReview; onReset: () => void }) {
  const b = band(review.score)
  return (
    <div className="space-y-5" aria-live="polite">
      <div className={cn(card, 'flex flex-col gap-5 sm:flex-row sm:items-center')}>
        <ScoreRing score={review.score} caption="Profile score" />
        <div className="min-w-0 flex-1 space-y-2">
          <p className={cn('text-sm font-semibold uppercase tracking-[0.2em]', b.text)}>{review.verdict}</p>
          <p className="text-sm text-slate-400">{review.summary}</p>
          {review.limited ? (
            <p className="flex gap-2 text-sm text-amber-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              Only the public part of your profile could be read, so this score is a lower bound. Upload the PDF for the full score.
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-2 self-start rounded-full border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> Check another
        </button>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className={card} aria-labelledby="li-breakdown">
          <h3 id="li-breakdown" className="text-lg font-semibold text-white">
            Score breakdown
          </h3>
          <ul className="mt-4 space-y-4">
            {review.sections.map((section) => (
              <li key={section.name}>
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="font-medium text-slate-200">{section.name}</span>
                  <span className={cn('font-mono font-semibold', band(section.score).text)}>
                    {section.points ?? 0} / {section.max}
                  </span>
                </div>
                <div className="mt-1.5 h-2 rounded-full bg-slate-800">
                  <div className={cn('h-2 rounded-full', band(section.score).bar)} style={{ width: `${section.score}%` }} />
                </div>
                <p className="mt-1.5 text-sm text-slate-400">{section.feedback}</p>
              </li>
            ))}
          </ul>
          <details className="mt-5 text-sm text-slate-400">
            <summary className="cursor-pointer font-medium text-slate-300">How is this score calculated?</summary>
            <p className="mt-2">
              Points are computed in code from facts read off your profile, so the same profile always gets the same score: Headline 15, About 20,
              Experience 25, Skills &amp; role keywords 20, Education 5, Extras (certifications, projects, honors) 10, Profile basics 5.
            </p>
          </details>
        </section>

        <section className={card} aria-labelledby="li-checks">
          <h3 id="li-checks" className="text-lg font-semibold text-white">
            Checklist
          </h3>
          <ul className="mt-3 space-y-1.5">
            {review.checks.map((check) => (
              <li key={check.label} className="flex gap-2 text-sm text-slate-300">
                {check.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-label="Passed" /> : <X className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-label="Failed" />}
                {check.label}
              </li>
            ))}
          </ul>

          <h3 className="mt-6 text-lg font-semibold text-white">Role keywords</h3>
          <p className="mt-3 text-xs font-semibold uppercase tracking-[0.18em] text-emerald-300">Found ({review.matchedKeywords.length})</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {review.matchedKeywords.map((k) => (
              <span key={k} className="rounded-full bg-emerald-500/10 px-3 py-1 text-sm text-emerald-300">
                {k}
              </span>
            ))}
          </div>
          <p className="mt-4 text-xs font-semibold uppercase tracking-[0.18em] text-rose-300">Missing ({review.missingKeywords.length})</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {review.missingKeywords.map((k) => (
              <span key={k} className="rounded-full border border-dashed border-rose-400/50 px-3 py-1 text-sm text-rose-300">
                {k}
              </span>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">Add a keyword only if it is true for you.</p>
        </section>
      </div>

      <section className={card} aria-labelledby="li-fixes">
        <h3 id="li-fixes" className="text-lg font-semibold text-white">
          What to fix
        </h3>
        <ol className="mt-4 space-y-3">
          {review.improvements.map((item, index) => (
            <li key={index} className="rounded-2xl border border-slate-800 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase', priorityStyle[item.priority])}>{item.priority}</span>
                <span className="font-medium text-white">{item.issue}</span>
              </div>
              <p className="mt-1.5 text-sm text-slate-400">{item.fix}</p>
            </li>
          ))}
        </ol>
      </section>

      {review.headlineSuggestions.length ? (
        <section className={card} aria-labelledby="li-headlines">
          <h3 id="li-headlines" className="text-lg font-semibold text-white">
            Headline options
          </h3>
          <ul className="mt-3 space-y-2">
            {review.headlineSuggestions.map((headline) => (
              <li key={headline} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 p-3 text-sm text-slate-200">
                <span className="min-w-0 flex-1">{headline}</span>
                <CopyButton value={headline} label="Copy" />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {review.aboutRewrite ? (
        <section className={card} aria-labelledby="li-about">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 id="li-about" className="text-lg font-semibold text-white">
              About draft
            </h3>
            <CopyButton value={review.aboutRewrite} label="Copy draft" />
          </div>
          <p className="mt-1 text-sm text-slate-400">Written only from what is on your profile. Replace placeholders like [X%] with real numbers.</p>
          <p className="mt-3 whitespace-pre-line rounded-2xl border border-emerald-400/30 bg-emerald-500/5 p-4 text-sm text-slate-200">{review.aboutRewrite}</p>
        </section>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        {review.strengths.length ? (
          <section className={card} aria-labelledby="li-strengths">
            <h3 id="li-strengths" className="text-lg font-semibold text-white">
              What already works
            </h3>
            <ul className="mt-3 space-y-2">
              {review.strengths.map((s) => (
                <li key={s} className="flex gap-2 text-sm text-slate-300">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                  {s}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <section className={card} aria-labelledby="li-manual">
          <h3 id="li-manual" className="text-lg font-semibold text-white">
            Check these yourself
          </h3>
          <p className="mt-1 text-sm text-slate-400">They are not in a PDF or text, so they are not part of the score.</p>
          <ul className="mt-3 space-y-2">
            {review.notMeasured.map((item) => (
              <li key={item} className="flex gap-2 text-sm text-slate-300">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-500" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}

export default function LinkedInScorePage() {
  const [mode, setMode] = useState<LinkedInSource>('pdf')
  const [role, setRole] = useState('')
  const [experience, setExperience] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [url, setUrl] = useState('')
  const [pasted, setPasted] = useState('')
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [review, setReview] = useState<LinkedInReview | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const pick = (f: File | undefined) => {
    setError(null)
    if (!f) return
    if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) return setError('Please upload a PDF.')
    if (f.size > maxResumeBytes) return setError('The PDF is too large (max 3 MB).')
    setFile(f)
  }

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    pick(e.dataTransfer.files[0])
  }

  const hasInput = mode === 'pdf' ? Boolean(file) : mode === 'url' ? url.trim().length > 8 : pasted.trim().length >= 80
  const ready = Boolean(role && experience && hasInput) && !loading

  const analyze = async () => {
    if (!ready) return
    setLoading(true)
    setError(null)
    try {
      const result = await requestLinkedInReview(
        mode === 'pdf' && file
          ? { role, experience, source: 'pdf', pdfBase64: await fileToBase64(file) }
          : mode === 'url'
            ? { role, experience, source: 'url', url: url.trim() }
            : { role, experience, source: 'text', text: pasted.trim() },
      )
      setReview(result)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check the profile. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-indigo-300">LinkedIn profile score</p>
        <h1 className="mt-2 text-2xl font-semibold text-white sm:text-3xl">How strong is your LinkedIn profile?</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-400">
          Get a score out of 100 for your headline, About, experience, skills and more, with the missing keywords for your target role and ready-to-copy
          headline and About drafts. Your profile is only used for this check and is not stored.
        </p>
      </div>

      {review ? (
        <Report review={review} onReset={() => setReview(null)} />
      ) : loading ? (
        <ScanLoader variant="linkedin" />
      ) : (
        <>
          <div className={cn(card, 'grid gap-5 md:grid-cols-2')}>
            <div className="space-y-2">
              <label htmlFor="li-role" className="flex items-center gap-2 text-sm font-semibold text-white">
                <Briefcase className="h-4 w-4" aria-hidden="true" /> Target Role
              </label>
              <Select id="li-role" value={role} onChange={setRole} placeholder="Select Role" options={resumeRoles} />
            </div>
            <div className="space-y-2">
              <label htmlFor="li-exp" className="flex items-center gap-2 text-sm font-semibold text-white">
                <Clock className="h-4 w-4" aria-hidden="true" /> Experience Level
              </label>
              <Select id="li-exp" value={experience} onChange={setExperience} placeholder="Select Experience" options={resumeExperienceLevels} />
            </div>
          </div>

          <div className={card}>
            <div role="tablist" aria-label="How to provide your profile" className="flex flex-wrap gap-2">
              {modes.map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={mode === key}
                  onClick={() => {
                    setMode(key)
                    setError(null)
                  }}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition',
                    mode === key ? 'border-indigo-400 bg-indigo-500/10 text-white' : 'border-slate-700 text-slate-300 hover:text-white',
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>

            <div className="mt-5">
              {mode === 'pdf' ? (
                <>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault()
                      setDragging(true)
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={onDrop}
                    className={cn('rounded-2xl border-2 border-dashed p-8 text-center transition', dragging ? 'border-indigo-400 bg-indigo-500/5' : 'border-slate-700')}
                  >
                    <Upload className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
                    {file ? (
                      <p className="mt-3 flex items-center justify-center gap-2 text-sm font-medium text-white">
                        <FileText className="h-4 w-4" aria-hidden="true" /> {file.name}
                        <button type="button" onClick={() => setFile(null)} aria-label="Remove file" className="rounded-full p-1 text-slate-400 hover:text-white">
                          <X className="h-4 w-4" />
                        </button>
                      </p>
                    ) : (
                      <>
                        <p className="mt-3 text-sm text-slate-300">Drag your LinkedIn PDF here, or</p>
                        <button type="button" onClick={() => inputRef.current?.click()} className="mt-2 rounded-full bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400">
                          Choose PDF
                        </button>
                      </>
                    )}
                    <input ref={inputRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
                  </div>
                  <p className="mt-3 text-sm text-slate-400">
                    On LinkedIn open your profile, then <span className="text-slate-200">More → Save to PDF</span>. Max 3 MB.
                  </p>
                </>
              ) : null}

              {mode === 'url' ? (
                <div className="space-y-3">
                  <label htmlFor="li-url" className="text-sm font-semibold text-white">
                    LinkedIn profile link
                  </label>
                  <input
                    id="li-url"
                    type="url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://www.linkedin.com/in/your-name"
                    className="w-full rounded-2xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none placeholder:text-slate-600 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-400/30"
                  />
                  <p className="text-sm text-slate-400">
                    LinkedIn often shows anonymous visitors only a sign-in page. If the link cannot be read, you will get a message, and the PDF option always works. A
                    link gives a lower-bound score because only the public part is visible.
                  </p>
                </div>
              ) : null}

              {mode === 'text' ? (
                <div className="space-y-3">
                  <label htmlFor="li-text" className="text-sm font-semibold text-white">
                    Paste your profile text
                  </label>
                  <textarea
                    id="li-text"
                    value={pasted}
                    onChange={(e) => setPasted(e.target.value.slice(0, maxLinkedInTextLength))}
                    rows={10}
                    placeholder="Headline, About, each role with its lines, skills, education, certifications…"
                    className="w-full resize-y rounded-2xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none placeholder:text-slate-600 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-400/30"
                  />
                  <p className="text-xs text-slate-500">
                    {pasted.length.toLocaleString()} / {maxLinkedInTextLength.toLocaleString()} characters. The profile address and location help the score; include them if you can.
                  </p>
                </div>
              ) : null}
            </div>
          </div>

          {error ? (
            <p role="alert" className="flex gap-2 rounded-2xl border border-rose-700/40 bg-rose-950/60 p-4 text-sm text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {error}
            </p>
          ) : null}

          <button
            type="button"
            onClick={() => void analyze()}
            disabled={!ready}
            className="w-full rounded-full bg-indigo-500 px-6 py-3 text-sm font-semibold text-white transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Check my LinkedIn score
          </button>
        </>
      )}
    </div>
  )
}
