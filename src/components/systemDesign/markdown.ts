export const slugify = (text: string) => text.toLowerCase().replace(/[`*_]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** Second-level headings of an article, for its table of contents. */
export function headingsOf(markdown: string) {
  const withoutCode = markdown.replace(/^```[\s\S]*?^```/gm, '')
  return Array.from(withoutCode.matchAll(/^## (.+)$/gm), ([, title]) => ({ title: title.replace(/[`*]/g, ''), id: slugify(title) }))
}
