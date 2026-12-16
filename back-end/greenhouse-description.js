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
  /\b(?:visa|immigration|employment-based) sponsorship\b|\bsponsor(?:s|ed|ing|ship)?\b.{0,30}\b(?:visas?|work permits?)\b/i,
  /\b(?:authori[sz]ed to work|right to work|eligib(?:le|ility) to work)\b/i,
  /\b(?:work authori[sz]ation|work permit)\b/i,
]
const boilerplate = /\b(?:export (?:control|licen[sc]e|laws?)|equal opportunity|reasonable accommodation|genetic information)\b/i
const roleWording = /\b(?:must|required?|requires|need|without|offer|provide|possess|sponsors?|eligible|availab\w*|unable|cannot|current(?:ly)?|valid|no)\b/i
const qualifier = /^(?:however|but|except|unless|unfortunately|note|eligibility|this (?:applies|requirement|benefit|policy))\b/i
const limit = /\b(?:no|not|only|unless|except\w*|exclu\w*|limited|restricted|(?:in)?eligible|(?:un)?available|unable|cannot|qualify|depend\w*|case[- ]by[- ]case|full-time)\b|n[’']t\b/i
const sponsorship = /\bsponsor(?:s|ed|ing|ship)?\b/i

export function descriptionParagraphs(content) {
  if (typeof content !== 'string') return []
  const html = /^\s*&lt;/i.test(content) ? convert(content, { wordwrap: false, preserveNewlines: true }) : content
  return convert(html, paragraphsOptions).split(/\n{2,}/).map(paragraph => paragraph.trim()).filter(Boolean)
}

const employerSentences = paragraphs => paragraphs.flatMap(paragraph => paragraph.split('\n').flatMap(line =>
  Array.from(sentences.segment(line), ({ segment }) => segment.trim().replace(/^[-*•]\s*/, '')))).filter(Boolean)

// Quote every authorization statement with the caveats that follow it, or nothing when a limit is unclear.
function authorizationExcerpt(lines) {
  const quoted = []
  let following = false
  for (const line of lines) {
    const stated = !boilerplate.test(line) && authorizationPatterns.some(pattern => pattern.test(line))
    const related = !boilerplate.test(line) && sponsorship.test(line)
    if (stated || (following && (related || qualifier.test(line)))) {
      quoted.push(line)
      following = true
    } else if (limit.test(line) ? following || related : quoted.length && related) {
      return undefined
    } else {
      following = false
    }
  }
  const excerpt = quoted.join(' ')
  if (excerpt.length <= 360 && quoted.some(line => roleWording.test(line))) return excerpt
}

function payExcerpt(lines) {
  const start = lines.findIndex(line => !boilerplate.test(line) &&
    /\b(?:base (?:pay|salary|compensation)|salary range|hourly (?:pay|rate)|compensation range)\b/i.test(line) &&
    /(?:[$£€]|\b(?:USD|CAD|AUD|EUR|GBP)\s*)\s*\d/.test(line))
  if (start < 0) return undefined
  const end = lines.findIndex((line, index) => index > start && !qualifier.test(line))
  const excerpt = lines.slice(start, end < 0 ? undefined : end).join(' ')
  if (excerpt.length <= 360) return excerpt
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
  const lines = employerSentences(paragraphs)
  return { workAuthorization: authorizationExcerpt(lines), pay: structuredPay(payRanges) || payExcerpt(lines) }
}

export function listingDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value) || !Number.isFinite(Date.parse(value))) return undefined
  const day = value.slice(0, 10)
  if (new Date(day).toISOString().slice(0, 10) === day) return day
}
