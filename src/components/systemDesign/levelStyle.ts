import type { SystemDesignLevel } from '../../data/systemDesign'

export const levelStyle: Record<SystemDesignLevel, string> = {
  Beginner: 'border-emerald-500/40 text-emerald-400',
  Intermediate: 'border-amber-500/40 text-amber-400',
  Advanced: 'border-rose-500/40 text-rose-400',
}
