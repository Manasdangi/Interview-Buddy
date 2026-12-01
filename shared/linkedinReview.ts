// Shared between the LinkedIn score page and the API.
import type { ResumeCheck, ResumeImprovement, ResumeSectionScore } from './resumeReview'

export const maxLinkedInTextLength = 20_000

export type LinkedInSource = 'pdf' | 'url' | 'text'

export type LinkedInReview = {
  score: number
  verdict: string
  summary: string
  sections: ResumeSectionScore[]
  checks: ResumeCheck[]
  matchedKeywords: string[]
  missingKeywords: string[]
  strengths: string[]
  improvements: ResumeImprovement[]
  headlineSuggestions: string[]
  aboutRewrite: string
  /** Things the score cannot see from a PDF or text: the person should check these on the profile itself. */
  notMeasured: string[]
  source: LinkedInSource
  /** True when only the public part of the profile could be read, so the score is a lower bound. */
  limited: boolean
}
