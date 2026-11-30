import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { flowLanes, parseFlow } from '../components/systemDesign/flow'
import { guideId, systemDesignQuestions } from '../data/systemDesign'

const folder = new URL('../content/system-design/', import.meta.url)
const read = (id: string) => readFileSync(new URL(`${id}.md`, folder), 'utf8')

const sections = [
  'What the interviewer is testing',
  'The whole flow at a glance',
  'Questions to ask first',
  'Requirements',
  'High-level design (HLD)',
  'Low-level design (LLD)',
  'Data model',
  'API design',
  'Key flow',
  'Deep dives',
  'Performance, accessibility and security',
  'Trade-offs',
  'Follow-up questions',
  '60-second recap',
]

/** The text of one `## ` section, up to the next one. */
function section(article: string, title: string) {
  const start = article.indexOf(`\n## ${title}`) + 1 || (article.startsWith(`## ${title}`) ? 0 : -1)
  if (start < 0) return ''
  const end = article.indexOf('\n## ', start + 3)
  return article.slice(start, end < 0 ? undefined : end)
}

describe('flow diagrams', () => {
  it('numbers steps across parts and reads the optional fields', () => {
    const flow = parseFlow('== One\nuser | Clicks\n== Two\napp | Saves | Locally | ! Offline: later')
    expect(flow.parts.map((part) => part.title)).toEqual(['One', 'Two'])
    expect(flow.parts[1].steps[0]).toEqual({ number: 2, lane: 'app', title: 'Saves', detail: 'Locally', problem: 'Offline: later' })
  })

  it('renames the lanes', () => {
    const flow = parseFlow('lanes: A | B | C | D\n== One\nserver | Replies')
    expect(flowLanes.map((lane) => flow.lanes[lane])).toEqual(['A', 'B', 'C', 'D'])
  })

  it('rejects mistakes instead of dropping steps', () => {
    expect(() => parseFlow('== One\nclient | Clicks')).toThrow()
    expect(() => parseFlow('user | Clicks')).toThrow()
    expect(() => parseFlow('lanes: A | B')).toThrow()
  })
})

describe('system design content', () => {
  it('lists 20 questions with unique ids', () => {
    expect(systemDesignQuestions).toHaveLength(20)
    expect(new Set(systemDesignQuestions.map((question) => question.id)).size).toBe(20)
  })

  it('has exactly one article for every question, plus the guide', () => {
    const files = readdirSync(folder).sort()
    const expected = [guideId, ...systemDesignQuestions.map((question) => question.id)].map((id) => `${id}.md`).sort()
    expect(files).toEqual(expected)
  })

  it.each(systemDesignQuestions.map((question) => question.id))('%s is complete', (id) => {
    const article = read(id)
    const headings = [...article.matchAll(/^## (.+)$/gm)].map((match) => match[1])
    expect(headings.map((heading) => sections.find((name) => heading.startsWith(name)) ?? heading)).toEqual(sections)

    // One picture of the whole journey, short enough to take in and with at least one failure shown.
    const flow = parseFlow(section(article, 'The whole flow at a glance').match(/```flow\n([\s\S]*?)\n```/)![1])
    const steps = flow.parts.flatMap((part) => part.steps)
    expect(flow.parts.length).toBeGreaterThanOrEqual(3)
    expect(flow.parts.every((part) => part.steps.length > 0)).toBe(true)
    expect(steps.length).toBeLessThanOrEqual(18)
    expect(steps.some((step) => step.problem)).toBe(true)
    expect(new Set(steps.map((step) => step.lane)).size).toBeGreaterThanOrEqual(3)
    expect(steps.every((step) => step.title.length <= 55 && (step.detail ?? '').length <= 60 && (step.problem ?? '').length <= 60)).toBe(true)

    // Both levels of design are drawn, not only described.
    expect(section(article, 'High-level design (HLD)')).toContain('```mermaid')
    expect(section(article, 'Low-level design (LLD)')).toContain('```mermaid')
    expect(section(article, 'Key flow')).toContain('sequenceDiagram')
    expect(article.match(/```mermaid/g)!.length).toBeGreaterThanOrEqual(4)

    expect(article.match(/^\s*```/gm)!.length % 2).toBe(0)
    expect(article.split(/\s+/).length).toBeGreaterThan(1200)
  })
})
