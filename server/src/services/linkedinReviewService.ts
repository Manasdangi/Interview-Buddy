import { maxLinkedInTextLength, type LinkedInReview, type LinkedInSource } from '../../../shared/linkedinReview.js'
import { maxResumeBytes, resumeExperienceLevels, resumeRoles, type ResumeImprovement } from '../../../shared/resumeReview.js'
import { HttpError } from '../utils/httpError.js'
import { parseJsonObject } from './aiResponseParsing.js'
import type { Keyword } from './atsScore.js'
import { generateJson, generateJsonFromPdf, type JsonSchema } from './claudeService.js'
import { computeLinkedInScore, linkedInVerdict, type LinkedInExperience, type LinkedInFacts } from './linkedinScore.js'
import { parseKeywords } from './resumeReviewService.js'

const str = { type: 'string' }
const strList = { type: 'array', items: str }
const count = { type: 'number' }

export const linkedinSchema: JsonSchema = {
  type: 'object',
  properties: {
    isLinkedInProfile: { type: 'boolean', description: 'False if the document is clearly not a LinkedIn profile or CV-like profile.' },
    profileText: { ...str, description: 'The full profile text copied word for word in reading order. Do not summarise or add anything.' },
    headline: { ...str, description: 'The headline line under the name ("" if none).' },
    location: { ...str, description: 'Location shown on the profile ("" if none).' },
    about: { ...str, description: 'The About / Summary section text, copied exactly ("" if none).' },
    profileUrl: { ...str, description: 'The linkedin.com/in/... address if it appears anywhere ("" if not).' },
    hasContactInfo: { type: 'boolean', description: 'True if an email, phone, website or portfolio is listed.' },
    experiences: {
      type: 'array',
      description: 'Every role, most recent first.',
      items: {
        type: 'object',
        properties: { title: str, company: str, dates: str, bullets: { ...strList, description: 'Each achievement/description line of the role, copied exactly. Empty if the role has no description.' } },
        required: ['title', 'company', 'dates', 'bullets'],
      },
    },
    hasUnexplainedGap: { type: 'boolean', description: 'True if there is a gap of more than 6 months between roles with no entry covering it.' },
    skills: { ...strList, description: 'Every skill listed in the Skills / Top skills section.' },
    educationCount: count,
    hasDegree: { type: 'boolean', description: 'True if a degree and field of study are named.' },
    certifications: { ...count, description: 'Number of licenses and certifications.' },
    projects: { ...count, description: 'Number of projects or publications.' },
    otherExtras: { ...count, description: 'Total number of honors and awards, languages and volunteer entries.' },
    jobTitle: { ...str, description: 'The target role in its most common form, e.g. "Frontend Engineer".' },
    titleAliases: { ...strList, description: 'Up to 4 common variants of that title.' },
    keywords: {
      type: 'array',
      description: 'The 15–20 skills recruiters search for when hiring this role at this level. Choose them from the role, not from the profile.',
      items: {
        type: 'object',
        properties: {
          term: str,
          aliases: { ...strList, description: 'Other spellings, e.g. ["JS", "ECMAScript"] for JavaScript.' },
          type: { type: 'string', enum: ['hard', 'soft'] },
          importance: { type: 'string', enum: ['required', 'preferred'] },
        },
        required: ['term', 'aliases', 'type', 'importance'],
      },
    },
    summary: { ...str, description: '2–3 sentences on how a recruiter would see this profile.' },
    strengths: { ...strList, description: '3–5 concrete strengths.' },
    improvements: {
      type: 'array',
      description: '4–6 actionable fixes, most important first.',
      items: { type: 'object', properties: { priority: { type: 'string', enum: ['high', 'medium', 'low'] }, issue: str, fix: str }, required: ['priority', 'issue', 'fix'] },
    },
    headlineSuggestions: { ...strList, description: '3 headline options under 220 characters, using only facts in the profile.' },
    aboutRewrite: { ...str, description: 'A draft About section (600–1,200 characters) in first person using only facts in the profile. Use placeholders like [X%] for any number that is not stated.' },
  },
  required: [
    'isLinkedInProfile', 'profileText', 'headline', 'location', 'about', 'profileUrl', 'hasContactInfo', 'experiences', 'hasUnexplainedGap', 'skills',
    'educationCount', 'hasDegree', 'certifications', 'projects', 'otherExtras', 'jobTitle', 'titleAliases', 'keywords', 'summary', 'strengths',
    'improvements', 'headlineSuggestions', 'aboutRewrite',
  ],
}

const SYSTEM_PROMPT = `You are a LinkedIn profile parser and an expert technical recruiter.
Extract facts from the profile accurately; a separate program computes the score from your facts, so do not score anything.
Copy text exactly. Choose keywords from the target role, never from the profile.
Be specific and honest in the advice, and never invent employers, metrics or skills.`

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const list = (value: unknown, max: number) => (Array.isArray(value) ? value.map(text).filter(Boolean).slice(0, max) : [])
const whole = (value: unknown) => {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 100) : 0
}
const objects = (value: unknown) => (Array.isArray(value) ? value.map((s) => (s && typeof s === 'object' ? (s as Record<string, unknown>) : {})) : [])

export const notMeasured = [
  'Profile photo (a clear, friendly headshot gets far more views)',
  'Banner image',
  'Recommendations (aim for 2–3 recent ones)',
  'Featured section (pin your best project, post or link)',
  'Open to Work / creator mode settings',
  'Recent posting and engagement',
]

export function parseLinkedInReview(raw: string, context: { source: LinkedInSource; limited: boolean; fallbackUrl?: string }): LinkedInReview {
  const data = parseJsonObject(raw)
  if (!data) throw new HttpError(502, 'Could not read the review. Please try again.')

  const experiences: LinkedInExperience[] = objects(data.experiences)
    .map((x) => ({ title: text(x.title), company: text(x.company), dates: text(x.dates), bullets: list(x.bullets, 20) }))
    .filter((x) => x.title || x.company)
    .slice(0, 20)

  const keywords: Keyword[] = parseKeywords(data.keywords)
  const facts: LinkedInFacts = {
    headline: text(data.headline),
    location: text(data.location),
    about: text(data.about),
    profileUrl: text(data.profileUrl) || context.fallbackUrl || '',
    hasContactInfo: data.hasContactInfo === true,
    experiences,
    hasUnexplainedGap: data.hasUnexplainedGap === true,
    skills: list(data.skills, 60),
    educationCount: whole(data.educationCount),
    hasDegree: data.hasDegree === true,
    certifications: whole(data.certifications),
    projects: whole(data.projects),
    otherExtras: whole(data.otherExtras),
    profileText: typeof data.profileText === 'string' ? data.profileText : '',
    jobTitle: text(data.jobTitle),
    titleAliases: list(data.titleAliases, 4),
    keywords,
  }

  const notProfile = data.isLinkedInProfile === false
  const result = computeLinkedInScore(facts)
  const improvements: ResumeImprovement[] = objects(data.improvements)
    .map((s) => ({
      priority: (['high', 'medium', 'low'].includes(String(s.priority)) ? s.priority : 'medium') as ResumeImprovement['priority'],
      issue: text(s.issue),
      fix: text(s.fix),
    }))
    .filter((s) => s.issue || s.fix)
    .slice(0, 8)

  return {
    score: notProfile ? 0 : result.score,
    verdict: notProfile ? 'This does not look like a LinkedIn profile' : linkedInVerdict(result.score),
    summary: text(data.summary),
    sections: result.sections,
    checks: result.checks,
    matchedKeywords: result.matchedKeywords,
    missingKeywords: result.missingKeywords,
    strengths: list(data.strengths, 6),
    improvements,
    headlineSuggestions: list(data.headlineSuggestions, 3),
    aboutRewrite: text(data.aboutRewrite),
    notMeasured,
    source: context.source,
    limited: context.limited,
  }
}

// ---- reading a public profile from its URL (best effort: LinkedIn usually asks anonymous visitors to sign in) ----

const linkedinHost = /^(?:[a-z]{2,3}\.)?(?:www\.)?linkedin\.com$/i
const blockedMessage =
  'LinkedIn did not show this profile without signing in, so it cannot be read from the link. Open your profile → More → Save to PDF and upload it here, or paste your profile text.'

export function parseProfileUrl(input: string) {
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`)
  } catch {
    throw new HttpError(400, 'Enter a valid LinkedIn profile link, like https://www.linkedin.com/in/your-name')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new HttpError(400, 'Enter a valid LinkedIn profile link.')
  if (!linkedinHost.test(url.hostname) || !/^\/in\/[^/]+/.test(url.pathname)) {
    throw new HttpError(400, 'Enter a LinkedIn profile link, like https://www.linkedin.com/in/your-name')
  }
  const slug = url.pathname.split('/')[2]
  return { slug, href: `https://www.linkedin.com/in/${slug}/` }
}

const decode = (value: string) =>
  value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))

/** Turns the public HTML of a profile into plain text from its JSON-LD and meta tags. Returns '' when nothing useful is there. */
export function publicProfileText(html: string) {
  const parts: string[] = []
  for (const match of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (node: unknown): void => {
        if (Array.isArray(node)) return node.forEach(walk)
        if (!node || typeof node !== 'object') return
        const item = node as Record<string, unknown>
        for (const key of ['name', 'jobTitle', 'description', 'headline', 'addressLocality']) {
          if (typeof item[key] === 'string') parts.push(`${key}: ${item[key]}`)
        }
        for (const value of Object.values(item)) if (value && typeof value === 'object') walk(value)
      }
      walk(JSON.parse(match[1]))
    } catch {
      /* ignore malformed JSON-LD */
    }
  }
  for (const name of ['og:title', 'og:description', 'description']) {
    const tag = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]+content=["']([^"']*)["']`, 'i'))
    if (tag?.[1]) parts.push(decode(tag[1]))
  }
  return [...new Set(parts.map((p) => decode(p).trim()).filter(Boolean))].join('\n')
}

async function fetchPublicProfile(href: string) {
  let response: Response
  try {
    response = await fetch(href, {
      redirect: 'follow',
      signal: AbortSignal.timeout(12_000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
        Accept: 'text/html,application/xhtml+xml',
      },
    })
  } catch {
    throw new HttpError(422, blockedMessage)
  }
  // Redirects must stay on LinkedIn.
  if (!linkedinHost.test(new URL(response.url).hostname) || /authwall|\/login|\/uas\//.test(response.url) || !response.ok) {
    throw new HttpError(422, blockedMessage)
  }
  const profile = publicProfileText((await response.text()).slice(0, 2_000_000))
  if (profile.length < 120) throw new HttpError(422, blockedMessage)
  return profile
}

// ---- entry point ----

export type LinkedInReviewInput = {
  role?: unknown
  experience?: unknown
  source?: unknown
  pdfBase64?: unknown
  text?: unknown
  url?: unknown
}

export async function reviewLinkedIn(input: LinkedInReviewInput): Promise<LinkedInReview> {
  const role = text(input.role)
  const experience = text(input.experience)
  if (!(resumeRoles as readonly string[]).includes(role)) throw new HttpError(400, 'Choose a target role.')
  if (!(resumeExperienceLevels as readonly string[]).includes(experience)) throw new HttpError(400, 'Choose an experience level.')
  const source = input.source
  const intro = [`Target role: ${role}`, `Experience level: ${experience}`]

  if (source === 'pdf') {
    const pdf = typeof input.pdfBase64 === 'string' ? input.pdfBase64.replace(/^data:application\/pdf;base64,/, '') : ''
    if (!pdf) throw new HttpError(400, 'Upload your LinkedIn profile as a PDF.')
    if (!pdf.startsWith('JVBER')) throw new HttpError(400, 'That file is not a PDF. On LinkedIn open your profile → More → Save to PDF.')
    if (Math.floor((pdf.length * 3) / 4) > maxResumeBytes) throw new HttpError(413, 'The PDF is too large (max 3 MB).')
    const raw = await generateJsonFromPdf(SYSTEM_PROMPT, pdf, [...intro, 'Extract the facts from the attached LinkedIn profile and return them with your advice.'].join('\n\n'), linkedinSchema, 10_000)
    return parseLinkedInReview(raw, { source: 'pdf', limited: false })
  }

  if (source === 'text' || source === 'url') {
    let profile: string
    let fallbackUrl: string | undefined
    if (source === 'url') {
      const { href } = parseProfileUrl(text(input.url))
      fallbackUrl = href
      profile = await fetchPublicProfile(href)
    } else {
      profile = text(input.text)
      if (profile.length < 80) throw new HttpError(400, 'Paste more of your profile text (headline, About, experience, skills).')
      if (profile.length > maxLinkedInTextLength) throw new HttpError(400, `The text is too long (max ${maxLinkedInTextLength} characters).`)
    }
    const raw = await generateJson(
      SYSTEM_PROMPT,
      [...intro, `Profile text:\n"""\n${profile}\n"""`, 'Extract the facts from this LinkedIn profile text and return them with your advice.'].join('\n\n'),
      linkedinSchema,
      { long: true },
    )
    return parseLinkedInReview(raw, { source, limited: source === 'url', fallbackUrl })
  }

  throw new HttpError(400, 'Choose how to provide your profile: PDF, link or pasted text.')
}
