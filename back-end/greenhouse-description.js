import { convert } from 'html-to-text'

const paragraphsOptions = {
  wordwrap: false,
  selectors: [
    { selector: 'a', options: { ignoreHref: true } },
    { selector: 'img', format: 'skip' },
  ],
}
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' })
const authorizationPatterns = [
  /\b(?:visa|immigration|employment-based) sponsorship\b|\bsponsor(?:s|ed|ing|ship)?\b.{0,30}\b(?:visa|work permit)\b/i,
  /\b(?:authori[sz]ed to work|right to work|eligib(?:le|ility) to work)\b/i,
  /\b(?:work authori[sz]ation|work permit)\b/i,
]
const boilerplate = /\b(?:export (?:control|licen[sc]e|laws?)|equal opportunity|reasonable accommodation|genetic information)\b/i
const roleWording = /\b(?:must|required?|requires|need|without|offer|provide|possess|sponsors?|eligible|availab\w*|unable|cannot|current(?:ly)?|valid|no)\b/i
const qualifier = /^(?:however|but|except|eligibility|this (?:applies|requirement))\b/i

export function descriptionParagraphs(content) {
  if (typeof content !== 'string') return []
  const html = /^\s*&lt;/i.test(content) ? convert(content, { wordwrap: false, preserveNewlines: true }) : content
  return convert(html, paragraphsOptions).split(/\n{2,}/).map(paragraph => paragraph.trim()).filter(Boolean)
}

function employerSentences(paragraphs) {
  return paragraphs.flatMap(paragraph => paragraph.split('\n').flatMap(line => {
    const parts = Array.from(sentences.segment(line), ({ segment }) => segment.trim().replace(/^[-*•]\s*/, ''))
    return parts.map((sentence, index) => {
      let excerpt = sentence
      for (const next of parts.slice(index + 1, index + 3)) {
        if (!qualifier.test(next)) break
        excerpt += ` ${next}`
      }
      return { sentence, excerpt }
    })
  })).filter(({ excerpt }) => excerpt && excerpt.length <= 360 && !boilerplate.test(excerpt))
}

function structuredPay(ranges) {
  if (!Array.isArray(ranges)) return ''
  return ranges.flatMap(range => {
    const { min_cents: min, max_cents: max, currency_type: currency, title } = range ?? {}
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || max < min ||
        typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return []
    const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
    const values = min === max ? amount.format(min / 100) : `${amount.format(min / 100)}–${amount.format(max / 100)}`
    const label = typeof title === 'string' && title.trim().replace(/:$/, '')
    return [`${currency} ${values}${label ? ` (${label})` : ''}`]
  }).join(' · ')
}

export function descriptionMetadata(paragraphs, payRanges) {
  const snippets = employerSentences(paragraphs)
  const workAuthorization = authorizationPatterns.map(pattern =>
    snippets.find(({ sentence }) => pattern.test(sentence) && roleWording.test(sentence))?.excerpt,
  ).find(Boolean)
  const pay = structuredPay(payRanges) || snippets.find(({ sentence }) =>
    /\b(?:base (?:pay|salary|compensation)|salary range|hourly (?:pay|rate)|compensation range)\b/i.test(sentence) &&
    /(?:[$£€]|\b(?:USD|CAD|AUD|EUR|GBP)\s*)\s*\d/.test(sentence),
  )?.excerpt
  return { workAuthorization, pay }
}

export function listingDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value) || !Number.isFinite(Date.parse(value))) return undefined
  const day = value.slice(0, 10)
  if (new Date(day).toISOString().slice(0, 10) === day) return day
}
