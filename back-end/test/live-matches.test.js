import { randomUUID } from 'node:crypto'
import { mock } from 'node:test'
import { expect, use } from 'chai'
import { default as chaiHttp, request } from 'chai-http'
import { connectDatabase, disconnectDatabase } from '../db.js'
import Profile from '../models/Profile.js'
import SavedMatchResult from '../models/SavedMatchResult.js'
import app from '../test-support/app.js'
import { mockJobCollection } from '../test-support/job-catalog.js'
import { quotaMessage } from '../geminiQuota.js'

use(chaiHttp)

describe('live job analysis', () => {
  const email = `live-match-${randomUUID()}@example.test`
  let agent
  let profile
  let catalog

  before(async () => {
    await connectDatabase({ test: true })
    agent = request.agent(app)
    const signup = await agent.post('/api/signup').send({
      name: 'Synthetic Applicant', email, password: 'synthetic-match-password',
    })
    expect(signup).to.have.status(201)
    const saved = await agent.post('/api/profile').send({
      ...signup.body.profile,
      major: 'Computer Science',
      graduationDate: '2028-05-01',
      workAuthorization: 'Authorized to work in the United States',
      skills: ['React', 'Python'],
    })
    expect(saved).to.have.status(200)
    profile = { id: saved.body.id, revision: saved.body.revision }
  })

  beforeEach(() => { catalog = mockJobCollection() })
  afterEach(async () => {
    delete app.locals.generateJobAnalysis
    catalog.restore()
    await SavedMatchResult.deleteMany({ 'result.profileId': profile.id })
  })

  after(async () => {
    agent?.close()
    await Profile.deleteOne({ accountEmail: email })
    await disconnectDatabase()
  })

  it('returns immediate skills coverage without calling the provider or saving an analysis', async () => {
    app.locals.generateJobAnalysis = async () => { throw new Error('Unexpected provider call') }
    const response = await agent.post('/api/matches/brightspace-software-intern')
      .send({ profile, generate: false })
    expect(response).to.have.status(200)
    expect(response.body).to.include({ source: 'skills', score: 67, profileId: profile.id, profileRevision: profile.revision })
    expect(response.body.missingSkills).to.deep.equal(['Git'])
    expect(await SavedMatchResult.countDocuments({ 'result.profileId': profile.id })).to.equal(0)
  })

  it('scores a profile saved from a resume that has skills and no work authorization', async () => {
    const complete = (await agent.get('/api/profile')).body
    try {
      const parsed = await agent.post('/api/profile').send({ ...complete, graduationDate: '', workAuthorization: '' })
      const saved = { id: parsed.body.id, revision: parsed.body.revision }
      const basic = await agent.post('/api/matches/brightspace-software-intern').send({ profile: saved, generate: false })
      expect(basic).to.have.status(200)
      expect(basic.body).to.include({ source: 'skills', score: 67 })
    } finally {
      const current = (await agent.get('/api/profile')).body
      const restored = await agent.post('/api/profile').send({ ...complete, revision: current.revision })
      profile = { id: restored.body.id, revision: restored.body.revision }
    }
  })

  it('scores a listing with skills and no qualification text, and leaves unscorable jobs unknown', async () => {
    const path = '/api/matches/brightspace-software-intern'
    catalog.catalog[0].requirements = []
    const basic = await agent.post(path).send({ profile, generate: false })
    expect(basic.body).to.include({ source: 'skills', score: 67 })
    expect(await agent.post(path).send({ profile, generate: true })).to.have.status(404)

    delete catalog.catalog[0].match.skillWeights
    const unknown = await agent.post(path).send({ profile, generate: false })
    expect(unknown.body).to.include({ source: 'skills', score: null })
  })

  it('keeps a regular account on its personal analysis when local demo mode is enabled', async () => {
    const demoMode = process.env.MATCH_DEMO_MODE
    process.env.MATCH_DEMO_MODE = '1'
    const path = '/api/matches/brightspace-software-intern'
    const listing = structuredClone(catalog.catalog[0])
    const savedProfile = (await agent.get('/api/profile')).body
    let calls = 0
    app.locals.generateJobAnalysis = async () => {
      calls++
      return { fit: [] }
    }
    try {
      const basic = await agent.post(path).send({ profile, generate: false })
      expect(basic).to.have.status(200)
      expect(basic.body).to.include({ source: 'skills', score: 67 })
      expect(calls).to.equal(0)

      const generated = await agent.post(path).send({ profile, generate: true })
      expect(generated).to.have.status(200)
      expect(generated.body).to.include({ profileId: profile.id, profileRevision: profile.revision, score: 67 })
      const cached = await agent.post(path).send({ profile, generate: false })
      expect(cached.body).to.deep.equal(generated.body)
      expect(calls).to.equal(1)
      expect(catalog.catalog[0]).to.deep.equal(listing)
      expect((await agent.get('/api/profile')).body).to.deep.equal(savedProfile)
    } finally {
      if (demoMode === undefined) delete process.env.MATCH_DEMO_MODE
      else process.env.MATCH_DEMO_MODE = demoMode
    }
  })

  it('generates one grounded result and reuses it for concurrent requests and future reads', async () => {
    let calls = 0
    app.locals.generateJobAnalysis = async ({ evidence }) => {
      calls++
      expect(evidence).to.include({ score: 67 })
      expect(evidence).not.to.have.property('email')
      return { fit: [
        { skill: 'Python', requirement: 'Experience with Python or JavaScript.' },
      ] }
    }
    const path = '/api/matches/brightspace-software-intern'
    const [first, second] = await Promise.all([
      agent.post(path).send({ profile, generate: true }),
      agent.post(path).send({ profile, generate: true }),
    ])
    const subsequent = await agent.post(path).send({ profile, generate: false })
    expect(first).to.have.status(200)
    expect(first.body).to.include({ score: 67, profileId: profile.id, profileRevision: profile.revision })
    expect(first.body.missingSkills).to.deep.equal(['Git'])
    expect(second.body).to.deep.equal(first.body)
    expect(subsequent.body).to.deep.equal(first.body)
    expect(calls).to.equal(1)
    catalog.catalog[0].requirements.push('Able to write unit tests.')
    const lookup = await agent.post(path).send({ profile, generate: false })
    expect(lookup.body).to.include({ source: 'skills', score: 67 })
  })

  it('rejects unsupported evidence without saving it', async () => {
    const path = '/api/matches/brightspace-software-intern'
    app.locals.generateJobAnalysis = async () => ({ fit: [
      { skill: 'React', requirement: 'Available for the full summer internship.' },
    ] })
    const invalid = await agent.post(path).send({ profile, generate: true })
    expect(invalid).to.have.status(502)
    const lookup = await agent.post(path).send({ profile, generate: false })
    expect(lookup.body.source).to.equal('skills')
  })

  it('sends only scoring evidence and retries after the provider rejects a request', async () => {
    const previousKey = process.env.GEMINI_API_KEY
    process.env.GEMINI_API_KEY = 'synthetic-key'
    const responses = [
      new Response(null, { status: 503 }),
      new Response(null, { status: 429 }),
      Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
        fit: [{ skill: 'Python', requirement: 'Experience with Python or JavaScript.' }],
      }) }] } }] }),
    ]
    const transport = mock.method(globalThis, 'fetch', async (url, options) => {
      expect(url).to.match(/^https:\/\/generativelanguage\.googleapis\.com\//)
      expect(options.headers['x-goog-api-key']).to.equal('synthetic-key')
      const payload = JSON.parse(options.body)
      expect(payload.generationConfig).to.include({ temperature: 0, maxOutputTokens: 1024 })
      expect(payload.systemInstruction.parts[0].text).to.include('score is fixed skill coverage')
      const evidence = JSON.parse(payload.contents[0].parts[0].text)
      expect(evidence).to.have.all.keys('title', 'requirements', 'matched', 'missing', 'score')
      return responses.shift()
    })
    const path = '/api/matches/brightspace-software-intern'
    try {
      const unavailable = await agent.post(path).send({ profile, generate: true })
      expect(unavailable).to.have.status(503)
      expect(unavailable.body).to.deep.equal({ error: 'Match analysis is unavailable. Try again.' })
      const quota = await agent.post(path).send({ profile, generate: true })
      expect(quota).to.have.status(429)
      expect(quota.body).to.deep.equal({ code: 'AI_QUOTA_EXCEEDED', error: quotaMessage })
      const lookup = await agent.post(path).send({ profile, generate: false })
      expect(lookup.body).to.include({ source: 'skills', score: 67 })
      expect(transport.mock.callCount()).to.equal(2)
      expect(await agent.post(path).send({ profile, generate: true })).to.have.status(200)
      expect(transport.mock.callCount()).to.equal(3)
    } finally {
      transport.mock.restore()
      if (previousKey === undefined) delete process.env.GEMINI_API_KEY
      else process.env.GEMINI_API_KEY = previousKey
    }
  })

  it('discards generation when the job changes during the provider request', async () => {
    const path = '/api/matches/brightspace-software-intern'
    app.locals.generateJobAnalysis = async () => {
      catalog.catalog[0].requirements.push('Able to test a production build.')
      return { fit: [] }
    }
    expect(await agent.post(path).send({ profile, generate: true })).to.have.status(409)
    const lookup = await agent.post(path).send({ profile, generate: false })
    expect(lookup.body.source).to.equal('skills')
  })

  it('keeps saved results private and available after reconnecting to MongoDB', async () => {
    const path = '/api/matches/brightspace-software-intern'
    app.locals.generateJobAnalysis = async () => ({ fit: [] })
    const generated = await agent.post(path).send({ profile, generate: true })
    expect(generated).to.have.status(200)

    await disconnectDatabase()
    await connectDatabase({ test: true })
    catalog.restore()
    catalog = mockJobCollection()
    const restored = await agent.post(path).send({ profile, generate: false })
    expect(restored.body).to.deep.equal(generated.body)

    const other = request.agent(app)
    const otherEmail = `live-match-${randomUUID()}@example.test`
    try {
      const signup = await other.post('/api/signup').send({
        name: 'Other Applicant', email: otherEmail, password: 'other-synthetic-password',
      })
      expect(signup).to.have.status(201)
      const saved = await other.post('/api/profile').send({
        ...signup.body.profile,
        major: 'Computer Science',
        graduationDate: '2028-05-01',
        workAuthorization: 'Authorized to work in the United States',
        skills: ['React', 'Python'],
      })
      expect(saved).to.have.status(200)
      expect(await other.post(path).send({ profile, generate: false })).to.have.status(400)
      const otherProfile = { id: saved.body.id, revision: saved.body.revision }
      const lookup = await other.post(path).send({ profile: otherProfile, generate: false })
      expect(lookup.body).to.include({ source: 'skills', profileId: otherProfile.id, score: 67 })
    } finally {
      other.close()
      await Profile.deleteOne({ accountEmail: otherEmail })
    }
  })
})
