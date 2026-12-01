import type { ResumeImprovement } from '../../../shared/resumeReview'

export const card = 'rounded-[1.5rem] border border-slate-800/80 bg-slate-950/90 p-5 shadow-soft sm:p-6'

export const band = (score: number) =>
  score >= 85
    ? { label: 'Ready to send', text: 'text-emerald-300', bar: 'bg-emerald-400', ring: '#34d399' }
    : score >= 70
      ? { label: 'Good, with fixes', text: 'text-indigo-300', bar: 'bg-indigo-400', ring: '#818cf8' }
      : score >= 50
        ? { label: 'Needs work', text: 'text-amber-300', bar: 'bg-amber-400', ring: '#fbbf24' }
        : { label: 'Major rework', text: 'text-rose-300', bar: 'bg-rose-400', ring: '#fb7185' }

export const priorityStyle: Record<ResumeImprovement['priority'], string> = {
  high: 'bg-rose-500/10 text-rose-300',
  medium: 'bg-amber-500/10 text-amber-300',
  low: 'bg-slate-800 text-slate-300',
}
