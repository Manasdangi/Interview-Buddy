import type { ResumeCheck, ResumeSectionScore } from '../../../shared/resumeReview.js'
import { containsTerm, keywordFound, normalize, type Keyword } from './atsScore.js'

export type LinkedInExperience = { title: string; company: string; dates: string; bullets: string[] }

export type LinkedInFacts = {
  headline: string
  location: string
  about: string
  profileUrl: string
  hasContactInfo: boolean
  experiences: LinkedInExperience[]
  hasUnexplainedGap: boolean
  skills: string[]
  educationCount: number
  hasDegree: boolean
  certifications: number
  projects: number
  otherExtras: number
  profileText: string
  jobTitle: string
  titleAliases: string[]
  keywords: Keyword[]
}

export const weights = { headline: 15, about: 20, experience: 25, skills: 20, education: 5, extras: 10, basics: 5 } as const

const ctaPattern = /\b(open to|reach out|get in touch|contact|email|e-mail|connect with|dm me|available for|hire)\b/i
const metricPattern = /\d+(?:[.,]\d+)?\s?(?:%|x\b|k\b|m\b|\+)|[$₹€£]\s?\d|\b\d{2,}\b/i
// LinkedIn's automatic address looks like "name-a1b2c3d4": a random 7–10 character tail that contains a digit.
const autoSlug = /-(?=[a-z0-9]*\d)[a-z0-9]{7,10}$/i

const clamp = (value: number, max: number) => Math.max(0, Math.min(max, Math.round(value)))

function slugOf(url: string) {
  return url.match(/linkedin\.com\/in\/([^/?#\s)]+)/i)?.[1] ?? ''
}

type Part = { points: number; max: number; notes: string[] }

function section(name: string, part: Part): ResumeSectionScore {
  const points = clamp(part.points, part.max)
  return {
    name,
    score: Math.round((points / part.max) * 100),
    points,
    max: part.max,
    feedback: part.notes.join(' ') || 'Nothing to fix here.',
  }
}

export function computeLinkedInScore(facts: LinkedInFacts) {
  const headline = facts.headline.trim()
  const about = facts.about.trim()
  const profile = normalize(facts.profileText || [headline, about, ...facts.skills, ...facts.experiences.flatMap((e) => [e.title, ...e.bullets])].join(' '))
  const headlineNorm = normalize(headline)
  const keywordsInHeadline = facts.keywords.filter((k) => keywordFound(headlineNorm, k)).length
  const keywordsInAbout = facts.keywords.filter((k) => keywordFound(normalize(about), k)).length
  const titles = [facts.jobTitle, ...facts.titleAliases].filter(Boolean)
  const slug = slugOf(facts.profileUrl)
  const allBullets = facts.experiences.flatMap((e) => e.bullets.map((b) => b.trim()).filter(Boolean))
  const quantified = allBullets.filter((b) => metricPattern.test(b)).length
  const quantifiedShare = allBullets.length ? quantified / allBullets.length : 0
  const latest = facts.experiences[0]

  // Headline (15)
  const h: Part = { points: 0, max: weights.headline, notes: [] }
  if (headline.length >= 40) h.points += 5
  else {
    h.points += headline.length >= 20 ? 3 : headline ? 1 : 0
    h.notes.push('Your headline is short. Use most of the 220 characters for role, stack and what you deliver.')
  }
  if (titles.some((t) => containsTerm(headlineNorm, t))) h.points += 5
  else h.notes.push(`Put your target role (${facts.jobTitle || 'e.g. Frontend Engineer'}) in the headline so recruiter searches find you.`)
  if (keywordsInHeadline >= 2) h.points += 5
  else {
    h.points += keywordsInHeadline * 2
    h.notes.push('Add 2–3 core skills to the headline (for example "React | TypeScript | Performance").')
  }

  // About (20)
  const a: Part = { points: 0, max: weights.about, notes: [] }
  if (!about) a.notes.push('There is no About section. It is the most-read part of a profile after the headline.')
  else {
    a.points += 4
    if (about.length >= 600 && about.length <= 2600) a.points += 8
    else if (about.length >= 300) {
      a.points += about.length > 2600 ? 6 : 5
      a.notes.push(about.length > 2600 ? 'Your About is very long. Aim for 600–2,000 characters.' : 'Your About is a little short. Aim for 600–2,000 characters.')
    } else {
      a.points += about.length >= 100 ? 2 : 0
      a.notes.push('Your About is too short to sell you. Write 4–6 short paragraphs or lines.')
    }
    if (metricPattern.test(about)) a.points += 3
    else a.notes.push('Add one or two numbers to your About (users, speed-ups, revenue, team size).')
    if (ctaPattern.test(about)) a.points += 3
    else a.notes.push('End the About with how to reach you or what you are open to.')
    if (keywordsInAbout >= 3) a.points += 2
    else a.notes.push('Mention more of your key skills in the About; LinkedIn search reads it.')
  }

  // Experience (25)
  const e: Part = { points: 0, max: weights.experience, notes: [] }
  e.points += facts.experiences.length >= 2 ? 5 : facts.experiences.length === 1 ? 3 : 0
  if (facts.experiences.length < 2) e.notes.push('List every relevant role, internships included.')
  e.points += (latest?.bullets.length ?? 0) >= 2 ? 5 : (latest?.bullets.length ?? 0) === 1 ? 3 : 0
  if ((latest?.bullets.length ?? 0) < 2) e.notes.push('Describe your current or latest role with at least 3–4 achievement lines.')
  e.points += allBullets.length >= 8 ? 5 : allBullets.length >= 4 ? 3 : allBullets.length >= 1 ? 1 : 0
  if (allBullets.length < 8) e.notes.push('Add more detail to your roles (8+ lines across the profile).')
  e.points += quantifiedShare >= 0.3 ? 5 : quantifiedShare >= 0.15 ? 3 : quantified > 0 ? 1 : 0
  if (quantifiedShare < 0.3) e.notes.push('Only a few experience lines have numbers. Aim for a metric in at least one line out of three.')
  e.points += facts.hasUnexplainedGap ? 2 : 5
  if (facts.hasUnexplainedGap) e.notes.push('There is an unexplained gap in your timeline. Add a line (learning, freelancing, break).')

  // Skills and keywords (20): 8 for the skills list, 12 for role keywords across the whole profile
  const found = facts.keywords.filter((k) => keywordFound(profile, k))
  const missing = facts.keywords.filter((k) => !found.includes(k))
  const weight = (k: Keyword) => (k.importance === 'required' ? 2 : 1)
  const total = facts.keywords.reduce((sum, k) => sum + weight(k), 0)
  const foundWeight = found.reduce((sum, k) => sum + weight(k), 0)
  const s: Part = { points: 0, max: weights.skills, notes: [] }
  const skillCount = facts.skills.length
  s.points += skillCount >= 15 ? 8 : skillCount >= 10 ? 6 : skillCount >= 5 ? 4 : skillCount >= 1 ? 2 : 0
  if (skillCount < 15) s.notes.push(`You list ${skillCount} skills. Add up to the 50 LinkedIn allows and pin the top 3.`)
  s.points += total ? (foundWeight / total) * 12 : 12
  if (missing.length) s.notes.push(`Missing role keywords: ${missing.slice(0, 6).map((k) => k.term).join(', ')}.`)

  // Education (5)
  const d: Part = { points: 0, max: weights.education, notes: [] }
  d.points += facts.educationCount > 0 ? 3 : 0
  d.points += facts.hasDegree ? 2 : 0
  if (!facts.educationCount) d.notes.push('Add your education, even if it is not the main selling point.')
  else if (!facts.hasDegree) d.notes.push('Add the degree and field of study.')

  // Extras (10)
  const x: Part = { points: 0, max: weights.extras, notes: [] }
  x.points += facts.certifications >= 2 ? 4 : facts.certifications === 1 ? 2 : 0
  if (facts.certifications < 2) x.notes.push('Add relevant licenses and certifications.')
  x.points += facts.projects >= 1 ? 3 : 0
  if (!facts.projects) x.notes.push('Add one or two projects with links.')
  x.points += facts.otherExtras >= 1 ? 3 : 0
  if (!facts.otherExtras) x.notes.push('Honors, languages or volunteering round the profile out.')

  // Basics (5)
  const b: Part = { points: 0, max: weights.basics, notes: [] }
  b.points += facts.location.trim() ? 2 : 0
  if (!facts.location.trim()) b.notes.push('Set your location; recruiters filter by it.')
  b.points += slug && !autoSlug.test(slug) ? 2 : 0
  if (!slug) b.notes.push('Your profile address was not visible. Check that you have a custom one.')
  else if (autoSlug.test(slug)) b.notes.push('Your profile URL has random characters. Customise it (linkedin.com/in/firstname-lastname).')
  b.points += facts.hasContactInfo ? 1 : 0
  if (!facts.hasContactInfo) b.notes.push('Add contact info (email, portfolio or website).')

  const sections = [
    section('Headline', h),
    section('About', a),
    section('Experience', e),
    section('Skills & keywords', s),
    section('Education', d),
    section('Extras', x),
    section('Profile basics', b),
  ]
  const score = sections.reduce((sum, p) => sum + (p.points ?? 0), 0)

  const checks: ResumeCheck[] = [
    { label: 'Headline is 40+ characters', ok: headline.length >= 40 },
    { label: 'Headline names your target role', ok: titles.some((t) => containsTerm(headlineNorm, t)) },
    { label: 'About section is 600–2,000 characters', ok: about.length >= 600 && about.length <= 2600 },
    { label: 'About has a number and a way to contact you', ok: metricPattern.test(about) && ctaPattern.test(about) },
    { label: 'Latest role has 3+ achievement lines', ok: (latest?.bullets.length ?? 0) >= 3 },
    { label: '30%+ of experience lines have a metric', ok: quantifiedShare >= 0.3 },
    { label: '15+ skills listed', ok: skillCount >= 15 },
    { label: 'Custom profile URL', ok: Boolean(slug) && !autoSlug.test(slug) },
    { label: 'Location set', ok: Boolean(facts.location.trim()) },
    { label: 'Certifications or projects listed', ok: facts.certifications + facts.projects > 0 },
  ]

  return { score, sections, checks, matchedKeywords: found.map((k) => k.term), missingKeywords: missing.map((k) => k.term) }
}

export function linkedInVerdict(score: number) {
  if (score >= 85) return 'All-star profile'
  if (score >= 70) return 'Strong, a few gaps'
  if (score >= 50) return 'Needs work'
  return 'Major rework needed'
}
