import type { LinkedInReview, LinkedInSource } from '../../shared/linkedinReview'
import { getAuthToken } from './authToken'

const baseURL = import.meta.env.VITE_API_BASE_URL || '/api'

export type LinkedInReviewRequest = { role: string; experience: string; source: LinkedInSource; pdfBase64?: string; text?: string; url?: string }

// The LinkedIn check shares the resume function (Vercel's plan limits how many functions there can be).
export async function requestLinkedInReview(input: LinkedInReviewRequest): Promise<LinkedInReview> {
  const token = getAuthToken()
  const response = await fetch(`${baseURL}/resume/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ mode: 'linkedin', ...input }),
  })
  const data = (await response.json().catch(() => ({}))) as { linkedin?: LinkedInReview; error?: string }
  if (!response.ok || !data.linkedin) {
    throw new Error(data.error || (response.status === 413 ? 'The PDF is too large (max 3 MB).' : 'Could not check the profile. Please try again.'))
  }
  return data.linkedin
}
