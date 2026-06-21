export type AIOperation = 'caseExplanation' | 'socialPost'
export type AIAccount = {
  credits: number
  plan: 'free' | 'pro'
  usageToday: number
  dailyLimit: number
}
export type AITemplate = {
  id: string
  title: string
  category: string
  credits: number
  style: string
  disclaimer: string
  watermark: string
  enabled: boolean
}
export type AIAsset = {
  id: number
  type: string
  templateId: string
  previewUrl: string
  thumbnailUrl: string
  provider: string
  creditsUsed: number
  createdAt: string
  content?: string
}
export type ProviderSummary = {
  selected: string
  fallback: string | null
  providers: Array<{ id: string, label: string, selected: boolean, ready: boolean, reason: string }>
}
export type ProviderStatus = { text: ProviderSummary, image: ProviderSummary }

const CREDIT_COSTS: Record<AIOperation, number> = {
  caseExplanation: 1,
  socialPost: 2,
}
export const DENTAL_IMAGE_BADGE_COST = 15

function screenshotBody(dataUrl: string, fields: Record<string, string> = {}) {
  const [header, encoded] = dataUrl.split(',')
  const mime = header.match(/data:(.*?);base64/)?.[1] || 'image/png'
  const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0))
  const body = new FormData()
  body.append('viewport', new Blob([bytes], { type: mime }), 'redacted-viewport.png')
  Object.entries(fields).forEach(([key, value]) => body.append(key, value))
  return body
}

export function estimateCreditCost(operation: AIOperation) {
  return CREDIT_COSTS[operation]
}

export function getAICredits(apiCall: any) {
  return apiCall('/api/ai/credits') as Promise<{ account: AIAccount }>
}

export function getAITemplates(apiCall: any) {
  return apiCall('/api/ai/templates') as Promise<{ templates: AITemplate[] }>
}

export function getProviderStatus(apiCall: any) {
  return apiCall('/api/ai/providers/status') as Promise<{ providers: ProviderStatus }>
}

export function getAIGenerationHistory(apiCall: any) {
  return apiCall('/api/ai/assets') as Promise<{ assets: AIAsset[] }>
}

export function generateCaseExplanation(apiCall: any, screenshotDataUrl: string, templateId: string, requirements: string) {
  return apiCall('/api/ai/case-explanation', {
    method: 'POST',
    body: screenshotBody(screenshotDataUrl, { templateId, requirements }),
  })
}

export function generateDentalEducationImage(
  apiCall: any,
  screenshotDataUrl: string,
  templateId: string,
  requirements: string,
  style: string
) {
  return apiCall('/api/ai/dental-image', {
    method: 'POST',
    body: screenshotBody(screenshotDataUrl, { templateId, requirements, style }),
  })
}

export function generateSocialPost(apiCall: any, screenshotDataUrl: string, templateId: string, requirements: string, style: string) {
  return apiCall('/api/ai/social-post', {
    method: 'POST',
    body: screenshotBody(screenshotDataUrl, { templateId, requirements, style }),
  })
}
