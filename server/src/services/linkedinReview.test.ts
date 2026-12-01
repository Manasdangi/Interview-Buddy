import { describe, expect, it } from 'vitest'
import { computeLinkedInScore, type LinkedInFacts } from './linkedinScore.js'
import { parseLinkedInReview, parseProfileUrl, publicProfileText } from './linkedinReviewService.js'

const keywords = [
  { term: 'React', aliases: [], type: 'hard' as const, importance: 'required' as const },
  { term: 'TypeScript', aliases: ['TS'], type: 'hard' as const, importance: 'required' as const },
  { term: 'Performance', aliases: [], type: 'hard' as const, importance: 'preferred' as const },
]

const strong: LinkedInFacts = {
  headline: 'Frontend Engineer | React | TypeScript | Performance and design systems at scale',
  location: 'Gurgaon, India',
  about: `${'I build fast, accessible React and TypeScript products. '.repeat(12)} Cut load time by 40%. Open to roles; reach out by email.`,
  profileUrl: 'www.linkedin.com/in/manas-raj-mnit',
  hasContactInfo: true,
  experiences: [
    { title: 'SDE II', company: 'A', dates: '2025', bullets: ['Cut LCP by 40%', 'Led team of 5', 'Shipped checkout to 2,000 users', 'Built design system'] },
    { title: 'Engineer', company: 'B', dates: '2023', bullets: ['Built UPI onboarding', 'Reduced crashes 30%', 'Owned payments', 'Wrote tests'] },
  ],
  hasUnexplainedGap: false,
  skills: Array.from({ length: 16 }, (_, i) => `Skill ${i}`),
  educationCount: 1,
  hasDegree: true,
  certifications: 2,
  projects: 2,
  otherExtras: 1,
  profileText: 'React TypeScript performance',
  jobTitle: 'Frontend Engineer',
  titleAliases: ['Frontend Developer'],
  keywords,
}

const empty: LinkedInFacts = {
  ...strong,
  headline: '',
  location: '',
  about: '',
  profileUrl: 'linkedin.com/in/john-doe-a1b2c3d4',
  hasContactInfo: false,
  experiences: [],
  skills: [],
  educationCount: 0,
  hasDegree: false,
  certifications: 0,
  projects: 0,
  otherExtras: 0,
  profileText: '',
}

describe('computeLinkedInScore', () => {
  it('gives a complete profile a high score and an empty one a low score', () => {
    expect(computeLinkedInScore(strong).score).toBeGreaterThanOrEqual(90)
    expect(computeLinkedInScore(empty).score).toBeLessThan(15)
  })

  it('section points add up to the total and never exceed their maximum', () => {
    const result = computeLinkedInScore(strong)
    expect(result.sections.reduce((sum, s) => sum + (s.points ?? 0), 0)).toBe(result.score)
    expect(result.sections.every((s) => (s.points ?? 0) <= (s.max ?? 0))).toBe(true)
    expect(result.sections.reduce((sum, s) => sum + (s.max ?? 0), 0)).toBe(100)
  })

  it('is deterministic', () => {
    expect(computeLinkedInScore(strong).score).toBe(computeLinkedInScore(strong).score)
  })

  it('detects LinkedIn auto-generated profile addresses', () => {
    const custom = computeLinkedInScore(strong).checks.find((c) => c.label === 'Custom profile URL')
    const auto = computeLinkedInScore(empty).checks.find((c) => c.label === 'Custom profile URL')
    expect(custom?.ok).toBe(true)
    expect(auto?.ok).toBe(false)
  })

  it('reports missing keywords', () => {
    const result = computeLinkedInScore({ ...strong, profileText: 'React only' })
    expect(result.matchedKeywords).toEqual(['React'])
    expect(result.missingKeywords).toEqual(['TypeScript', 'Performance'])
  })
})

describe('parseLinkedInReview', () => {
  it('scores zero when the document is not a profile', () => {
    const review = parseLinkedInReview(JSON.stringify({ isLinkedInProfile: false }), { source: 'pdf', limited: false })
    expect(review.score).toBe(0)
  })
})

describe('profile URLs', () => {
  it('accepts linkedin profile links and normalises them', () => {
    expect(parseProfileUrl('linkedin.com/in/manas-raj-mnit/?utm=x').href).toBe('https://www.linkedin.com/in/manas-raj-mnit/')
    expect(parseProfileUrl('https://in.linkedin.com/in/abc').slug).toBe('abc')
  })

  it('rejects other hosts and non-profile pages', () => {
    expect(() => parseProfileUrl('https://evil.com/in/abc')).toThrow()
    expect(() => parseProfileUrl('https://linkedin.com.evil.com/in/abc')).toThrow()
    expect(() => parseProfileUrl('https://www.linkedin.com/company/x')).toThrow()
    expect(() => parseProfileUrl('http://127.0.0.1/in/abc')).toThrow()
  })

  it('reads JSON-LD and meta tags from public HTML', () => {
    const html = `<meta property="og:title" content="Asha Rao - Frontend Engineer - Acme | LinkedIn"><script type="application/ld+json">{"@type":"Person","name":"Asha Rao","jobTitle":["Frontend Engineer"]}</script>`
    const out = publicProfileText(html)
    expect(out).toContain('name: Asha Rao')
    expect(out).toContain('Frontend Engineer')
    expect(publicProfileText('<html><body>Sign in</body></html>')).toBe('')
  })
})
