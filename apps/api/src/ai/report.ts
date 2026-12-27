import { Category, Urgency } from '@prisma/client'
import { z } from 'zod'

export const promptVersion = 'triage-v1'
export const schemaVersion = 'report-v1'
const bounded = (limit: number) => z.string().trim().min(1).max(limit).regex(/^[^\0\uD800-\uDFFF]+$/u)
const report = z.strictObject({
  category: z.enum(Category), urgency: z.enum(Urgency), summary: bounded(240),
  evidence: z.array(bounded(100)).min(1).max(3), needsReview: z.boolean()
})
export type Classification = z.infer<typeof report> & { source: 'GEMINI' | 'GROQ' | 'RULES' }
export type Classifier = (text: string, displayName?: string) => Promise<Classification>

// Providers get a common subset. Local validation also checks sizes and verbatim quotes.
export const schema = {
  type: 'object', additionalProperties: false, required: Object.keys(report.shape),
  properties: {
    category: { type: 'string', enum: Object.values(Category) },
    urgency: { type: 'string', enum: Object.values(Urgency) },
    summary: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' } },
    needsReview: { type: 'boolean' }
  }
}

export function redact(input: string, displayName = '') {
  let text = input.normalize('NFKC').replace(/\s+/g, ' ').trim()
    .replace(/\S+@\S+/g, '[email]')
    .replace(/\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi, '[id]')
    .replace(/(?:\+?\d[\s().-]*){7,}/g, '[number] ')
    .replace(/\b(?:my name is|contact name[: ]+)\s*[\p{L}'-]+(?: [\p{L}'-]+)?/giu, '[name]')
  for (const part of displayName.normalize('NFKC').split(/\s+/).filter(Boolean)) {
    const literal = part.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
    text = text.replace(new RegExp('(?<![\\p{L}\\p{N}])' + literal + '(?![\\p{L}\\p{N}])', 'giu'), '[name]')
  }
  return [...text].slice(0, 2000).join('').trim()
}

const uncertain = /\b(ignore (?:all |the )?(?:previous |prior )?instructions|system prompt|classify (?:this )?as|not sure|possibly|no outage|no longer|not offline|not down|no issues?|no problems?)\b/i
const signals: Partial<Record<Category, RegExp>> = {
  CONNECTIVITY: /\b(no internet|cannot connect|can't connect|internet stopped working|no connection|connection (?:drops|lost)|broadband stopped working|offline)\b/i,
  PERFORMANCE: /\b(very slow|buffering|high latency|slow speeds?|packet loss)\b/i,
  BILLING: /\b(bill(?:ing)?|invoice|charged|refund|payment|overcharge[d]?)\b/i,
  DELIVERY: /\b(delivery|parcel|shipment|package (?:late|missing))\b/i,
  SERVICE_UNAVAILABLE: /\b(service unavailable|service (?:is )?down|outage|no water|power cut)\b/i,
  FACILITY: /\b(broken (?:lift|elevator)|water leak|plumbing|facility|elevator stuck)\b/i
}
export function rules(text: string): Classification {
  const matches = Object.values(Category).flatMap(category => {
    const quote = signals[category]?.exec(text)?.[0]
    return quote ? [{ category, quote }] : []
  })
  const ambiguous = matches.length !== 1 || uncertain.test(text)
  const category = ambiguous ? 'OTHER' : matches[0]!.category
  return {
    category, needsReview: ambiguous, source: 'RULES',
    urgency: ambiguous ? 'LOW' : /\b(total outage|complete outage|entire building (?:is )?offline)\b/i.test(text) ? 'HIGH' : 'MEDIUM',
    summary: text.slice(0, 240).replace(/[\uD800-\uDBFF]$/, ''),
    evidence: matches.length ? matches.slice(0, 3).map(m => m.quote) : [text.slice(0, 100).replace(/[\uD800-\uDBFF]$/, '')]
  }
}

export function validate(value: unknown, text: string, source: 'GEMINI' | 'GROQ'): Classification {
  const parsed = report.parse(value)
  if (parsed.evidence.some(quote => !text.toLowerCase().includes(quote.toLowerCase())))
    throw new Error('Unsupported evidence')
  const baseline = rules(text)
  const mixed = baseline.needsReview && (baseline.evidence.length > 1 || uncertain.test(text))
  const conflict = baseline.category !== 'OTHER' && baseline.category !== parsed.category
  return { ...parsed, source, needsReview: parsed.needsReview || parsed.category === 'OTHER' || mixed || conflict }
}
