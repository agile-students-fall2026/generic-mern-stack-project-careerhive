import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Job from './models/Job.js'
import { descriptionMetadata, descriptionParagraphs, listingDay } from './greenhouse-description.js'

const boards = [
  { token: 'stripe', company: 'Stripe', host: 'stripe.com', sampleSize: 2 },
  { token: 'cloudflare', company: 'Cloudflare', host: 'cloudflare.com', sampleSize: 3 },
  { token: 'figma', company: 'Figma', host: 'figma.com', sampleSize: 3 },
  { token: 'anthropic', company: 'Anthropic', host: 'anthropic.com', sampleSize: 2 },
  { token: 'mongodb', company: 'MongoDB', host: 'mongodb.com' },
  { token: 'robinhood', company: 'Robinhood', host: 'robinhood.com' },
  { token: 'pinterest', company: 'Pinterest', host: 'pinterestcareers.com' },
  { token: 'coinbase', company: 'Coinbase', host: 'coinbase.com' },
  { token: 'scaleai', company: 'Scale AI', host: 'scale.com' },
  { token: 'verkada', company: 'Verkada', host: 'verkada.com' },
  { token: 'roblox', company: 'Roblox', host: 'careers.roblox.com' },
]
const boardHosts = ['boards.greenhouse.io', 'job-boards.greenhouse.io']
const selectedPosts = JSON.parse(readFileSync(new URL('./data/greenhouse-pilot.json', import.meta.url)))
const optionalFields = ['deadline', 'postedAt', 'pay', 'workAuthorization', 'match', 'jobType']

function normalizePost(board, post, detail, selection, lastCheckedAt) {
  const title = typeof post.title === 'string' && post.title.trim()
  const listedLocation = typeof post.location?.name === 'string' && post.location.name.trim()
  const url = URL.parse(post.absolute_url)
  const hosts = [board.host, `www.${board.host}`, ...boardHosts]
  if (!title || !listedLocation || url?.protocol !== 'https:' || !hosts.includes(url.hostname) ||
      url.username || url.password || url.port) {
    throw new Error(`Invalid title, location, or employer link on Greenhouse post ${post.id}.`)
  }
  const id = `greenhouse:${board.token}:${post.id}`
  const description = [detail.content, post.content].map(descriptionParagraphs)
    .find(paragraphs => /[\p{L}\p{N}]/u.test(paragraphs.join(''))) ?? []
  const { requirements = [], skillWeights, location = listedLocation, jobType = 'internship',
    experienceLevel = 'new-graduate', workArrangement = 'unknown', payUnit } = selection ?? {}
  const { workAuthorization, pay } = descriptionMetadata(description, detail.pay_input_ranges)
  const postedAt = listingDay(detail.first_published ?? post.first_published)
  const deadline = listingDay(Object.hasOwn(detail, 'application_deadline') ? detail.application_deadline : post.application_deadline)
  return {
    id, title, location, company: board.company, applicationUrl: url.href,
    description, requirements, experienceLevel, workArrangement,
    source: { provider: 'greenhouse', board: board.token, postId: post.id, lastCheckedAt },
    ...(selection && { jobType }),
    ...(postedAt && { postedAt }),
    ...(deadline && { deadline }),
    ...(pay && { pay: payUnit ? `${pay.replace(/ \(.*\)$/, '')} ${payUnit}` : pay }),
    ...(workAuthorization && { workAuthorization }),
    ...(Object.keys(skillWeights ?? {}).length && {
      match: { jobId: id, skillWeights, keyQualifications: requirements },
    }),
  }
}

async function getBoardResponse(url, fetchFeed) {
  return fetchFeed(url, { signal: AbortSignal.timeout(10000), redirect: 'error' })
    .catch(() => { throw new Error('Could not reach the Greenhouse job board.') })
}

async function readBoard(base, fetchFeed) {
  const response = await getBoardResponse(`${base}?content=true`, fetchFeed)
  if (!response.ok) throw new Error(`Greenhouse returned HTTP ${response.status}.`)
  const data = await response.json().catch(() => null)
  if (!Array.isArray(data?.jobs) || data.meta?.total !== data.jobs.length ||
      data.jobs.some(post => !Number.isSafeInteger(post?.id) || post.id < 1)) {
    throw new Error('Greenhouse returned an invalid or incomplete job board.')
  }
  const posts = new Map(data.jobs.map(post => [String(post.id), post]))
  if (posts.size !== data.jobs.length) throw new Error('Greenhouse returned duplicate post IDs.')
  return posts
}

// Reviewed pay comes from the employer page, so keep it only while that page still has the reviewed wording.
async function confirmReviewedPay(url, { label, wording }, fetchFeed) {
  try {
    const response = await fetchFeed(url, { signal: AbortSignal.timeout(10000) })
    if (!response.ok) return undefined
    const text = descriptionParagraphs(await response.text()).join(' ').replace(/\s+/g, ' ')
    return text.includes(wording) ? label : undefined
  } catch {
    return undefined
  }
}

function samplePostIds(posts, count, curated) {
  return [...posts].filter(([id, post]) =>
    !Object.hasOwn(curated, id) && post.internal_job_id && post.language === 'en' && typeof post.content === 'string',
  ).map(([id]) => [id, createHash('sha256').update(`careerhive-greenhouse-smoke-v1:${id}`).digest('hex')])
    .sort(([, a], [, b]) => a.localeCompare(b)).slice(0, count).map(([id]) => id)
}

export async function previewGreenhouseJobs(fetchFeed = fetch, { sample = false } = {}) {
  const jobs = []
  const missing = []
  const empty = []
  const unconfirmedPay = []
  const lastCheckedAt = new Date()
  for (const board of boards.filter(({ token, sampleSize }) => selectedPosts[token] || (sample && sampleSize))) {
    const base = `https://boards-api.greenhouse.io/v1/boards/${board.token}/jobs`
    const posts = await readBoard(base, fetchFeed)
    const curated = selectedPosts[board.token] ?? {}
    const ids = Object.keys(curated)
    if (sample && board.sampleSize) ids.push(...samplePostIds(posts, board.sampleSize, curated))
    for (const id of ids) {
      const post = posts.get(id)
      if (!post) {
        missing.push(id)
        continue
      }
      const response = await getBoardResponse(`${base}/${id}?pay_transparency=true`, fetchFeed)
      if (response.status === 404) {
        missing.push(id)
        continue
      }
      if (!response.ok) throw new Error(`Greenhouse post ${id} returned HTTP ${response.status}.`)
      const detail = await response.json().catch(() => null)
      if (detail?.id !== post.id) throw new Error(`Invalid details for Greenhouse post ${id}.`)
      const job = normalizePost(board, post, detail, curated[id], lastCheckedAt)
      if (!job.description.length) {
        empty.push(id)
        continue
      }
      if (!job.pay && curated[id]?.pay) {
        const pay = await confirmReviewedPay(job.applicationUrl, curated[id].pay, fetchFeed)
        if (pay) job.pay = pay
        else unconfirmedPay.push(id)
      }
      jobs.push(job)
    }
  }
  return { jobs, missing, empty, unconfirmedPay }
}

export function reviewedGreenhouseSnapshot(jobs) {
  if (!Array.isArray(jobs)) throw new Error('Expected an array of reviewed Greenhouse jobs.')
  const ids = new Set()
  for (const job of jobs) {
    const source = job?.source
    if (source?.provider !== 'greenhouse' || !Number.isSafeInteger(source.postId) ||
        !Object.hasOwn(selectedPosts, source.board) ||
        !Object.hasOwn(selectedPosts[source.board], source.postId) ||
        job.id !== `greenhouse:${source.board}:${source.postId}` ||
        typeof source.lastCheckedAt !== 'string' || !Number.isFinite(Date.parse(source.lastCheckedAt)) ||
        ids.has(job.id)) {
      throw new Error('Snapshot contains an invalid, unreviewed or duplicate Greenhouse job.')
    }
    ids.add(job.id)
  }
  return jobs
}

export async function upsertGreenhouseJobs(jobs) {
  await Promise.all(jobs.map(job => new Job(job).validate()))
  await Job.createIndexes()
  let inserted = 0
  let refreshed = 0
  for (const { id, ...fields } of jobs) {
    try {
      const update = { $set: fields }
      const missingFields = optionalFields.filter(field => !Object.hasOwn(fields, field))
      if (missingFields.length) update.$unset = Object.fromEntries(missingFields.map(field => [field, 1]))
      const result = await Job.updateOne({ id }, update, { upsert: true, runValidators: true })
      inserted += result.upsertedCount
      refreshed += result.matchedCount
    } catch (error) {
      throw new Error(`Stopped after ${inserted + refreshed} writes at job ${id}. Rerun the import to finish.`, { cause: error })
    }
  }
  return { inserted, refreshed }
}
