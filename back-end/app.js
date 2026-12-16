import express from 'express'
import { readFileSync } from 'node:fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { randomUUID } from 'node:crypto'
import { auth, getStarterDemoProfile, guestProfile } from './auth.js'
import { loadStoredProfile, storeProfile } from './profileStore.js'
import Job, { jobListingProjection } from './models/Job.js'
import Application from './models/Application.js'
import mongoose from 'mongoose'
import { mongoDiscussions } from './discussion-store.js'
import { DISCUSSION_TOPICS } from './models/Discussion.js'
import { receiveResume } from './resumeUpload.js'
import { extractResumeText, resumeFilename } from './resumeText.js'
import { loadResume, loadResumeText, replaceResume } from './resumeStore.js'
import { parseResumeText } from './resumeParse.js'
import { discardResumeReview, loadResumeReview, reviewIsCurrent, sameTime, saveResumeReview } from './resumeReviewStore.js'
import { analysisInput, generateAnalysis, readAnalysis, skillMatch } from './jobAnalysis.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const app = express()
const roles = JSON.parse(readFileSync(new URL('./data/roles.json', import.meta.url), 'utf8'))


const applicationStages = new Set([
  'Saved',
  'Preparing',
  'Applied',
  'Interview',
  'Rejected',
  'Offer',
])

app.use('/api', auth)

function textList(value) {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || item.trim() === '')) return null
  return value.map(item => item.trim())
}

function validProfile(body, savedProfile) {
  if (!body || typeof body !== 'object') return null
  if (body.id !== savedProfile.id) return null
  const fields = ['name', 'email', 'photo', 'degree', 'major', 'school', 'graduationDate', 'workAuthorization']
  if (!fields.every(key => typeof body[key] === 'string')) return null
  const skills = textList(body.skills)
  const locations = textList(body.locations)
  const lookingFor = textList(body.lookingFor)
  if (!skills || !locations || !lookingFor) return null
  if (lookingFor.some(role => !roles.includes(role))) return null
  return {
    id: savedProfile.id,
    revision: savedProfile.revision + 1,
    name: body.name.trim(),
    email: savedProfile.email,
    photo: body.photo.trim(),
    degree: body.degree.trim(),
    major: body.major.trim(),
    school: body.school.trim(),
    graduationDate: body.graduationDate.trim(),
    skills,
    lookingFor,
    locations,
    workAuthorization: body.workAuthorization.trim(),
  }
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true })
})

function catalogUnavailable(res) {
  return res.status(503).json({ error: 'Job catalog unavailable' })
}

app.use('/api/jobs', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  if (req.method !== 'GET') {
    return res.set('Allow', 'GET').status(405).json({ error: 'Method not allowed' })
  }
  if (req.originalUrl.split('?')[0] === '/api/jobs') {
    try {
      const jobs = await Job.find({}, jobListingProjection).sort({ catalogOrder: 1, id: 1 }).lean()
      return res.json(jobs)
    } catch {
      return catalogUnavailable(res)
    }
  }
  let id
  try {
    id = decodeURIComponent(req.path.slice(1))
  } catch {
    return res.status(400).json({ error: 'Invalid job identifier' })
  }
  try {
    const job = await Job.findOne({ id }, jobListingProjection).lean()
    return res.status(job ? 200 : 404).json(job ?? { error: 'Job not found' })
  } catch {
    return catalogUnavailable(res)
  }
})




// Only the account that wrote a post can change it. Seeded posts have no author account.
async function requirePostAuthor(req, res, next) {
  res.set('Cache-Control', 'no-store')

  if (!req.account || !req.authSession?.accountId) {
    return res.status(401).json({ error: 'Please sign in to change a post.' })
  }

  const store = req.app.locals.discussionStore ?? mongoDiscussions

  try {
    const author = await store.findAuthor({ id: req.params.postId, jobId: req.params.jobId })

    if (!author) return res.status(404).json({ error: 'Post not found.' })
    if (author.accountId !== String(req.authSession.accountId)) {
      return res.status(403).json({ error: 'You can only change your own posts.' })
    }
  } catch {
    return res.status(503).json({ error: 'Discussions are unavailable. Please try again.' })
  }

  req.discussionStore = store
  next()
}

app.patch('/api/discussions/:jobId/:postId', requirePostAuthor, express.json(), async (req, res) => {
  const { topic, body } = req.body ?? {}

  if (!DISCUSSION_TOPICS.includes(topic) || typeof body !== 'string' || !body.trim()) {
    return res.status(400).json({ error: 'Choose a topic and write a post.' })
  }

  try {
    const post = await req.discussionStore.update({
      id: req.params.postId,
      authorAccountId: req.authSession.accountId,
      topic,
      body: body.trim(),
    })

    return post ? res.json(post) : res.status(404).json({ error: 'Post not found.' })
  } catch {
    return res.status(503).json({ error: 'Could not save your changes. Please try again.' })
  }
})

app.delete('/api/discussions/:jobId/:postId', requirePostAuthor, async (req, res) => {
  try {
    await req.discussionStore.remove({
      id: req.params.postId,
      authorAccountId: req.authSession.accountId,
    })

    return res.status(204).end()
  } catch {
    return res.status(503).json({ error: 'Could not delete your post. Please try again.' })
  }
})

app.use('/api/discussions', express.json(), async (req, res) => {
  res.set('Cache-Control', 'no-store')

  const collection =
    req.originalUrl.split('?')[0] === '/api/discussions'

  const store =
    req.app.locals.discussionStore ?? mongoDiscussions

  if (req.method !== 'GET' && (collection || req.method !== 'POST')) {
    return res
      .set('Allow', collection ? 'GET' : 'GET, POST')
      .status(405)
      .json({ error: 'Method not allowed' })
  }

  let jobId

  try {
    if (!collection) {
      jobId = decodeURIComponent(req.path.slice(1))
    }
  } catch {
    return res.status(400).json({
      error: 'Invalid job identifier',
    })
  }

  if (req.method === 'GET') {
    const topic = req.query.topic

    if (topic !== undefined && !DISCUSSION_TOPICS.includes(topic)) {
      return res.status(400).json({
        error: 'Invalid discussion topic',
      })
    }

    try {
      const posts = await store.list({ jobId, topic, viewerId: req.authSession?.accountId })

      return res.json(posts)
    } catch {
      return res.status(503).json({
        error: 'Discussions are unavailable. Please try again.',
      })
    }
  }

  if (!req.account || !req.authSession?.accountId) {
    return res.status(401).json({
      error: 'Please sign in to post.',
    })
  }

  try {
    if (!(await Job.exists({ id: jobId }))) {
      return res.status(404).json({
        error: 'Job not found',
      })
    }
  } catch {
    return catalogUnavailable(res)
  }

  const {
    topic,
    body,
    anonymous = false,
    requestId,
  } = req.body ?? {}

  if (
    !DISCUSSION_TOPICS.includes(topic) ||
    typeof body !== 'string' ||
    !body.trim() ||
    typeof anonymous !== 'boolean'
  ) {
    return res.status(400).json({
      error: 'Choose a topic and write a post.',
    })
  }

  if (
    requestId !== undefined &&
    (
      typeof requestId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(requestId)
    )
  ) {
    return res.status(400).json({
      error: 'Invalid discussion request.',
    })
  }

  try {
    const post = await store.create({
      jobId,
      authorAccountId: req.authSession.accountId,
      author: req.account.profile.name,
      topic,
      body: body.trim(),
      anonymous,
      requestId,
    })

    return res.status(201).json(post)
  } catch (error) {
    if (error.code === 'DISCUSSION_REQUEST_CONFLICT') {
      return res.status(409).json({
        error: 'This discussion request has already been used.',
      })
    }

    if (error.code === 'DISCUSSION_DELETED') {
      return res.status(410).json({ error: 'This post was deleted.' })
    }

    return res.status(503).json({
      error: 'Could not save discussion. Please try again.',
    })
  }
}, (error, req, res, next) => {
  // A post link with broken % characters fails before any route runs.
  if (error instanceof URIError) {
    return res.status(400).json({ error: 'Invalid discussion link.' })
  }

  if (
    error.type !== 'entity.parse.failed' &&
    error.type !== 'entity.too.large'
  ) {
    return next(error)
  }

  res.status(error.status).json({
    error: 'Invalid discussion post.',
  })
})


function databaseReady() {
  return mongoose.connection.readyState === 1
}

function trackerUnavailable(res) {
  return res.status(503).json({ error: 'Tracker unavailable' })
}

function publicApplication(doc) {
  const { id, jobId, stage, note, updatedAt, history, listing } = doc.toObject()
  return { id, jobId, stage, note, updatedAt, history, listing }
}

app.post('/api/applications', express.json(), async (req, res) => {
  res.set('Cache-Control', 'no-store')

  if (!req.account) {
    return res.status(401).json({ error: 'Please sign in to save jobs.' })
  }

  const { jobId, stage = 'Saved', note = '' } = req.body ?? {}

  if (
    typeof jobId !== 'string' ||
    !applicationStages.has(stage) ||
    typeof note !== 'string' ||
    note.length > 1000
  ) {
    return res.status(400).json({ error: 'Invalid application data' })
  }

  let listing
  try {
    listing = await Job.findOne({ id: jobId }, 'title company applicationUrl deadline -_id').lean()
    if (!listing) return res.status(400).json({ error: 'Invalid application data' })
  } catch {
    return catalogUnavailable(res)
  }

  if (!databaseReady()) return trackerUnavailable(res)

  const ownerEmail = req.account.email
  const at = new Date().toISOString()

  try {
    if (await Application.exists({ ownerEmail, jobId })) {
      return res.status(409).json({ error: 'Application already exists' })
    }

    const application = await Application.create({
      id: 'application-' + randomUUID(),
      ownerEmail,
      jobId,
      listing,
      stage,
      note,
      updatedAt: at,
      history: [{ stage, at }],
    })

    return res.status(201).json(publicApplication(application))
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: 'Application already exists' })
    }
    return trackerUnavailable(res)
  }
})

app.post('/api/applications/:id', express.json(), handleApplicationUpdate)
app.patch('/api/applications/:id', express.json(), handleApplicationUpdate)

async function handleApplicationUpdate(req, res) {

  res.set('Cache-Control', 'no-store')

  if (!req.account) {
    return res.status(401).json({ error: 'Please sign in to update your tracker.' })
  }

  if (!databaseReady()) return trackerUnavailable(res)

  let application

  try {
    application = await Application.findOne({
      id: req.params.id,
      ownerEmail: req.account.email,
    })
  } catch {
    return trackerUnavailable(res)
  }

  if (!application) {
    return res.status(404).json({ error: 'Application not found' })
  }

  const change = req.body

  if (
    !change ||
    typeof change !== 'object' ||
    Array.isArray(change)
  ) {
    return res.status(400).json({ error: 'Invalid application update' })
  }

  const hasStage = Object.hasOwn(change, 'stage')
  const hasNote = Object.hasOwn(change, 'note')

  if (
    (!hasStage && !hasNote) ||
    Object.keys(change).some(key => !['stage', 'note'].includes(key)) ||
    (hasStage && !applicationStages.has(change.stage)) ||
    (hasNote && (typeof change.note !== 'string' || change.note.length > 1000))
  ) {
    return res.status(400).json({ error: 'Invalid application update' })
  }

  const stageChanged = hasStage && change.stage !== application.stage
  const noteChanged = hasNote && change.note !== application.note

  if (!stageChanged && !noteChanged) {
    return res.json(publicApplication(application))
  }

  const at = new Date().toISOString()

  if (stageChanged) {
    application.stage = change.stage
    application.history.push({ stage: change.stage, at })
  }

  if (hasNote) {
    application.note = change.note
  }

  application.updatedAt = at

  try {
    await application.save()
  } catch {
    return trackerUnavailable(res)
  }

  return res.json(publicApplication(application))
}


app.delete('/api/applications/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store')

  if (!req.account) {
    return res.status(401).json({ error: 'Please sign in to update your tracker.' })
  }

  if (!databaseReady()) return trackerUnavailable(res)

  try {
    const { deletedCount } = await Application.deleteOne({
      id: req.params.id,
      ownerEmail: req.account.email,
    })

    if (!deletedCount) {
      return res.status(404).json({ error: 'Application not found' })
    }

    return res.status(204).end()
  } catch {
    return trackerUnavailable(res)
  }
})



app.use('/api/applications', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const isCollection = req.originalUrl.split('?')[0] === '/api/applications'
  if (req.method !== 'GET') {
    const allowed = isCollection ? 'GET, POST' : 'GET, POST, PATCH, DELETE'

    return res.set('Allow', allowed)
      .status(405)
      .json({ error: 'Method not allowed' })
  }
  let id
  try {
    if (!isCollection) id = decodeURIComponent(req.path.slice(1))
  } catch {
    return res.status(400).json({ error: 'Invalid application identifier' })
  }
  // Signed-out visitors see an empty tracker so the app still loads.
  if (!req.account) {
    return isCollection
      ? res.json([])
      : res.status(404).json({ error: 'Application not found' })
  }
  if (!databaseReady()) return trackerUnavailable(res)
  const fields = { _id: 0, id: 1, jobId: 1, stage: 1, note: 1, updatedAt: 1, history: 1, listing: 1 }
  try {
    if (isCollection) {
      return res.json(await Application.find({ ownerEmail: req.account.email }, fields).sort({ _id: 1 }).lean())
    }
    const application = await Application.findOne({ id, ownerEmail: req.account.email }, fields).lean()
    return res.status(application ? 200 : 404).json(application ?? { error: 'Application not found' })
  } catch {
    return trackerUnavailable(res)
  }
})

app.use('/api/applications', (error, req, res, next) => {
  if (!(error instanceof URIError)) return next(error)
  res.set('Cache-Control', 'no-store').status(400).json({ error: 'Invalid application identifier' })
})

app.use('/api/matches', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.set('Allow', 'GET, POST').status(405).json({ error: 'Method not allowed' })
  }
  next()
})

app.use(express.json())

app.use('/api/matches', async (req, res) => {
  let saved
  const generate = req.body?.generate
  const fixtureRequest = req.app.locals.matchDemo && generate === undefined
  const demoEnabled = process.env.NODE_ENV !== 'production' && process.env.MATCH_DEMO_MODE === '1'
  const starter = req.account && (fixtureRequest || demoEnabled) ? getStarterDemoProfile(req.account) : null
  const live = req.method === 'POST' && !(fixtureRequest || starter)
  if (req.method === 'POST') {
    const requested = req.body?.profile
    const incomplete = { error: live ? 'A complete saved profile is required' : 'A complete saved demo profile is required' }
    if (generate !== undefined && typeof generate !== 'boolean') {
      return res.status(400).json({ error: 'Invalid match request' })
    }
    if (!req.account || requested?.id !== req.account.profileId ||
      !Number.isInteger(requested.revision) || requested.revision < 1) {
      return res.status(400).json(incomplete)
    }
    const unavailable = { error: 'Saved profile unavailable. Try again.' }
    if (!starter && mongoose.connection.readyState !== 1) {
      return res.status(503).json(unavailable)
    }
    try {
      saved = await loadStoredProfile(req.account.email) ?? starter
    } catch {
      return res.status(503).json(unavailable)
    }
    if (!saved || saved.id !== requested.id ||
      !Array.isArray(saved.skills) || !saved.skills.length ||
      !saved.skills.every(skill => typeof skill === 'string' && skill.trim())) {
      return res.status(400).json(incomplete)
    }
    if (saved.revision !== requested.revision) {
      return res.status(409).json({ error: 'Your saved profile has changed. Reload and try again.' })
    }
  }
  let jobId
  try {
    jobId = decodeURIComponent(req.path.slice(1))
  } catch {
    return res.status(400).json({ error: 'Invalid job identifier' })
  }
  const projection = live ? 'title requirements match -_id' : 'match -_id'
  let job
  try {
    job = await Job.findOne({ id: jobId }, projection).lean()
  } catch {
    return catalogUnavailable(res)
  }
  if (live) {
    const input = job && analysisInput(req.account.id, saved, jobId, job)
    if (!input) return res.status(404).json({ error: 'Match not found' })
    const canAnalyze = input.evidence.requirements.length > 0 && input.evidence.score !== null
    try {
      if (!generate) {
        const result = canAnalyze ? await readAnalysis(input) : null
        return res.json(result ?? { ...skillMatch(input), source: 'skills', fitExplanation: [] })
      }
      if (!canAnalyze) {
        return res.status(404).json({ error: 'Detailed analysis is unavailable for this listing.' })
      }
      const stillCurrent = async () => {
        const [latestProfile, latestJob] = await Promise.all([
          loadStoredProfile(req.account.email),
          Job.findOne({ id: jobId }, projection).lean(),
        ])
        return latestProfile && latestJob
          && analysisInput(req.account.id, latestProfile, jobId, latestJob)?.id === input.id
      }
      return res.json(await generateAnalysis(input, stillCurrent, req.app.locals.generateJobAnalysis))
    } catch (error) {
      return res.status(error.status ?? 503).json({
        code: error.status ? error.code : undefined,
        error: error.status ? error.message : 'Match analysis is unavailable. Try again.',
      })
    }
  }
  const match = job?.match
  const criteria = Object.entries(match?.skillWeights ?? {})
  if (!criteria.length) return res.status(404).json({ error: 'Match not found' })
  if (req.method === 'GET') return res.json(match)
  // Stored demo weights make profile edits observable without a live AI provider.
  const skills = new Set(saved.skills.map(skill => skill.trim().toLowerCase()))
  const present = criteria.filter(([skill]) => skills.has(skill.toLowerCase()))
  res.json({
    source: 'demo',
    jobId,
    profileId: saved.id,
    profileRevision: saved.revision,
    score: present.reduce((total, [, weight]) => total + weight, 0),
    summary: present.length
      ? 'Mock match based on your saved skills: ' + present.map(([skill]) => skill).join(', ') + '.'
      : "None of this role's listed skills are in your saved profile yet.",
    fitExplanation: present.map(([skill]) => 'Your saved profile includes ' + skill + '.'),
    missingSkills: criteria.filter(([skill]) => !skills.has(skill.toLowerCase())).map(([skill]) => skill),
    keyQualifications: match.keyQualifications,
  })
}, (error, req, res, next) => {
  if (error.type !== 'entity.parse.failed' && error.type !== 'entity.too.large') return next(error)
  res.status(error.status).json({ error: error.type === 'entity.too.large'
    ? 'Match request is too large' : 'A complete saved demo profile is required' })
})

app.use('/api/profile', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.set('Allow', 'GET, POST').status(405).json({ error: 'Method not allowed' })
  }
  next()
})

app.get('/api/profile', (req, res) => {
  res.json(req.account?.profile ?? guestProfile)
})

app.post('/api/profile', async (req, res) => {
  if (!req.account) return res.status(401).json({ error: 'Please sign in to save your profile.' })
  const nextProfile = validProfile(req.body, req.account.profile)
  if (!nextProfile) return res.status(400).json({ error: 'Profile is not valid' })
  try {
    if (req.body?.resumeReview) {
      const review = await loadResumeReview(req.account.email)
      const resume = await loadResumeText(req.account.email)
      if (!reviewIsCurrent(review, resume, req.account.profile.revision)
        || review.profileRevision !== req.body.resumeReview.profileRevision
        || !sameTime(review.resumeUpdatedAt, req.body.resumeReview.resumeUpdatedAt)) {
        return res.status(409).json({ error: 'This resume review is out of date. Review the resume again.' })
      }
    }
    const saved = await storeProfile(req.account.profile.email, nextProfile)
    req.account.profile = saved
    if (req.body?.resumeReview) await discardResumeReview(req.account.email)
    res.json(saved)
  } catch {
    res.status(500).json({ error: 'Profile could not be saved' })
  }
})

app.get('/api/roles', (req, res) => {
  res.set('Cache-Control', 'no-store')
  res.json(roles)
})

app.use('/api/resume', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.set('Allow', 'GET, POST').status(405).json({ error: 'Method not allowed' })
  }
  next()
})

app.get('/api/resume', async (req, res) => {
  if (!req.account) return res.status(401).json({ error: 'Sign in to view your resume.' })
  if (!databaseReady()) return res.status(503).json({ error: 'Resume storage is unavailable.' })
  try {
    const resume = await loadResume(req.account.email)
    if (!resume) return res.status(404).json({ error: 'No resume uploaded.' })
    res.json(resume)
  } catch {
    res.status(500).json({ error: 'Resume could not be loaded.' })
  }
})

app.post('/api/resume', receiveResume, async (req, res) => {
  if (!req.account) return res.status(401).json({ error: 'Sign in to upload a resume.' })
  if (!databaseReady()) return res.status(503).json({ error: 'Resume storage is unavailable.' })
  const file = req.file
  const filename = resumeFilename(file?.originalname)
  if (!file || file.mimetype !== 'application/pdf' || !filename) {
    return res.status(400).json({ error: 'Upload a PDF file.' })
  }
  if (!file.buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    return res.status(400).json({ error: 'This file is not a valid PDF.' })
  }
  try {
    const text = await extractResumeText(file.buffer)
    res.json(await replaceResume(req.account.email, { filename, text }))
  } catch (error) {
    const status = error.status === 400 ? 400 : 500
    res.status(status).json({
      error: status === 400 ? error.message : 'Resume could not be saved.',
    })
  }
})

app.get('/api/resume/review', async (req, res) => {
  if (!req.account) return res.status(401).json({ error: 'Sign in to review your resume.' })
  if (!databaseReady()) return res.status(503).json({ error: 'Resume review is unavailable. Try again or edit your profile.' })
  try {
    const review = await loadResumeReview(req.account.email)
    const resume = await loadResumeText(req.account.email)
    if (!reviewIsCurrent(review, resume, req.account.profile.revision)) {
      await discardResumeReview(req.account.email)
      return res.status(404).json({ error: 'No resume review is ready.' })
    }
    res.json(review)
  } catch {
    res.status(500).json({ error: 'Resume review is unavailable. Try again or edit your profile.' })
  }
})

app.post('/api/resume/review', async (req, res) => {
  if (!req.account) return res.status(401).json({ error: 'Sign in to review your resume.' })
  if (!databaseReady()) return res.status(503).json({ error: 'Resume review is unavailable. Try again or edit your profile.' })
  try {
    const resume = await loadResumeText(req.account.email)
    if (!resume?.text) return res.status(404).json({ error: 'No resume uploaded.' })
    const fields = await parseResumeText(resume.text)
    res.json(await saveResumeReview(req.account.email, {
      ...fields,
      resumeId: resume.id,
      resumeUpdatedAt: resume.updatedAt,
      profileRevision: req.account.profile.revision,
    }))
  } catch (error) {
    const status = error.status || 502
    res.status(status).json({
      code: error.status ? error.code : undefined,
      error: error.status ? error.message : 'Resume review is unavailable. Try again or edit your profile.',
    })
  }
})

app.post('/api/resume/review/cancel', async (req, res) => {
  if (!req.account) return res.status(401).json({ error: 'Sign in to review your resume.' })
  if (!databaseReady()) return res.status(503).json({ error: 'Resume review is unavailable. Try again or edit your profile.' })
  try {
    await discardResumeReview(req.account.email)
    res.json({ ok: true })
  } catch {
    res.status(500).json({ error: 'Resume review is unavailable. Try again or edit your profile.' })
  }
})

// Static: serve the built front end
const dist = path.join(__dirname, '..', 'front-end', 'dist')
app.use(express.static(dist))
app.get(/^(?!\/api).*/, (req, res) => {
  res.sendFile(path.join(dist, 'index.html'))
})

export default app
