import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { guideId, systemDesignQuestions } from '../data/systemDesign'

const folder = new URL('../content/system-design/', import.meta.url)
const read = (id: string) => readFileSync(new URL(`${id}.md`, folder), 'utf8')

const sections = [
  'What the interviewer is testing',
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

    // Both levels of design are drawn, not only described.
    expect(section(article, 'High-level design (HLD)')).toContain('```mermaid')
    expect(section(article, 'Low-level design (LLD)')).toContain('```mermaid')
    expect(section(article, 'Key flow')).toContain('sequenceDiagram')
    expect(article.match(/```mermaid/g)!.length).toBeGreaterThanOrEqual(4)

    expect(article.match(/^\s*```/gm)!.length % 2).toBe(0)
    expect(article.split(/\s+/).length).toBeGreaterThan(1200)
  })
})
