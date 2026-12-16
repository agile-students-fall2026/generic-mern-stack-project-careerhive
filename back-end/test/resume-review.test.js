import { use, expect } from 'chai'
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { default as chaiHttp, request } from 'chai-http'
import mongoose from 'mongoose'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import app from '../test-support/app.js'
import Profile from '../models/Profile.js'
import Resume from '../models/Resume.js'
import ResumeReview from '../models/ResumeReview.js'
import { connectDatabase, disconnectDatabase } from '../db.js'
import { mockJobCollection } from '../test-support/job-catalog.js'
import { parseResumeText, setResumeProvider } from '../resumeParse.js'
import { quotaMessage } from '../geminiQuota.js'

use(chaiHttp)

const email = 'review-a@example.test'
const otherEmail = 'review-b@example.test'
const resumeText = 'Sam Example\nB.S. Computer Science, Example University, expected May 2027\nSkills: Python, React, SQL'
const found = (value) => ({ value, evidence: value, status: 'found' })

function groundedReview() {
    return {
        degree: found('B.S.'),
        major: found('Computer Science'),
        school: found('Example University'),
        graduationDate: found('May 2027'),
        workAuthorization: { value: '', evidence: '', status: 'unknown' },
        skills: [
            found('Python'),
            found('React'),
            { value: 'Kubernetes', evidence: 'invented skill', status: 'found' },
        ],
    }
}

describe('resume review routes', function () {
    this.timeout(20000)
    let agent
    let other
    let catalog
    let profile

    before(async () => {
        await connectDatabase({ test: true })
        catalog = mockJobCollection()
        await Resume.deleteMany({ ownerEmail: { $in: [email, otherEmail] } })
        await ResumeReview.deleteMany({ ownerEmail: { $in: [email, otherEmail] } })
        await Profile.deleteMany({ accountEmail: { $in: [email, otherEmail] } })
        agent = request.agent(app)
        other = request.agent(app)
        const first = await agent.post('/api/signup').send({ name: 'Review A', email, password: 'demo-password' })
        const second = await other.post('/api/signup').send({ name: 'Review B', email: otherEmail, password: 'demo-password' })
        expect(first).to.have.status(201)
        expect(second).to.have.status(201)
        profile = first.body.profile
        await Resume.create({
            id: 'resume-review-a',
            ownerEmail: email,
            filename: 'example-resume.pdf',
            status: 'active',
            text: resumeText,
            updatedAt: new Date('2026-12-06T00:00:00.000Z'),
        })
        setResumeProvider(async () => groundedReview())
    })

    after(async () => {
        setResumeProvider()
        catalog?.restore()
        if (mongoose.connection.readyState === 1) {
            await Resume.deleteMany({ ownerEmail: { $in: [email, otherEmail] } })
            await ResumeReview.deleteMany({ ownerEmail: { $in: [email, otherEmail] } })
            await Profile.deleteMany({ accountEmail: { $in: [email, otherEmail] } })
            await disconnectDatabase()
        }
        agent?.close()
        other?.close()
    })

    it('does not review a resume when signed out', async () => {
        const res = await request.execute(app).post('/api/resume/review')
        expect(res).to.have.status(401)
        expect(await ResumeReview.findOne({ ownerEmail: email })).to.equal(null)
    })

    it('stores a grounded review without changing the profile or keeping invented skills', async () => {
        const created = await agent.post('/api/resume/review')
        expect(created).to.have.status(200)
        expect(created.body).to.not.have.property('text')
        expect(created.body.major).to.deep.equal(found('Computer Science'))
        expect(created.body.workAuthorization).to.deep.equal({ value: '', evidence: '', status: 'unknown' })
        expect(created.body.skills.map(skill => skill.value)).to.deep.equal(['Python', 'React', ''])
        expect(created.body.skills[2].status).to.equal('needs-review')
        expect((await agent.get('/api/profile')).body).to.deep.equal(profile)
        expect(await other.get('/api/resume/review')).to.have.status(404)
    })

    it('keeps the saved profile when the model output is invalid or the provider fails', async () => {
        setResumeProvider(async () => ({ degree: 'Computer Science' }))
        const invalid = await agent.post('/api/resume/review')
        expect(invalid).to.have.status(422)
        expect(invalid.body.error).to.equal('The resume review was not usable. Try again or edit your profile.')

        setResumeProvider(async () => { throw new Error('provider down') })
        const failed = await agent.post('/api/resume/review')
        expect(failed).to.have.status(502)
        expect(failed.body.error).to.equal('Resume review is unavailable. Try again or edit your profile.')
        expect((await agent.get('/api/profile')).body).to.deep.equal(profile)
        setResumeProvider(async () => groundedReview())
    })

    it('reports an exhausted Gemini quota without changing saved data', async () => {
        const previousKey = process.env.GEMINI_API_KEY
        process.env.GEMINI_API_KEY = 'synthetic-test-key'
        const saved = (await agent.get('/api/resume/review')).body
        const exhausted = { error: { status: 'RESOURCE_EXHAUSTED' } }
        const replies = [
            Response.json(exhausted, { status: 429 }),
            Response.json(exhausted, { status: 403 }),
            Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 }),
        ]
        const transport = mock.method(globalThis, 'fetch', async () => replies.shift())
        setResumeProvider()
        try {
            for (let attempt = 0; attempt < 2; attempt++) {
                const quota = await agent.post('/api/resume/review')
                expect(quota).to.have.status(429)
                expect(quota.body).to.deep.equal({ code: 'AI_QUOTA_EXCEEDED', error: quotaMessage })
            }
            const other = await agent.post('/api/resume/review')
            expect(other).to.have.status(502)
            expect(other.body).to.deep.equal({ error: 'Resume review is unavailable. Try again or edit your profile.' })
            expect((await agent.get('/api/resume/review')).body).to.deep.equal(saved)
            expect((await agent.get('/api/resume')).body.filename).to.equal('example-resume.pdf')
            expect((await agent.get('/api/profile')).body).to.deep.equal(profile)
        } finally {
            transport.mock.restore()
            setResumeProvider(async () => groundedReview())
            if (previousKey === undefined) delete process.env.GEMINI_API_KEY
            else process.env.GEMINI_API_KEY = previousKey
        }
    })

    it('cancels a review without changing the profile', async () => {
        expect(await agent.post('/api/resume/review')).to.have.status(200)
        const cancelled = await agent.post('/api/resume/review/cancel')
        expect(cancelled).to.have.status(200)
        expect(await agent.get('/api/resume/review')).to.have.status(404)
        expect((await agent.get('/api/profile')).body).to.deep.equal(profile)
    })

    it('saves only a confirmed review through the profile path and refreshes match revision', async () => {
        const created = await agent.post('/api/resume/review')
        expect(created).to.have.status(200)
        const saved = await agent.post('/api/profile').send({
            ...profile,
            degree: 'B.S.',
            major: 'Computer Science',
            school: 'Example University',
            graduationDate: 'May 2027',
            workAuthorization: 'U.S. citizen or permanent resident',
            skills: ['Python', 'React'],
            resumeReview: {
                profileRevision: created.body.profileRevision,
                resumeUpdatedAt: created.body.resumeUpdatedAt,
            },
        })
        expect(saved).to.have.status(200)
        expect(saved.body.revision).to.equal(profile.revision + 1)
        expect(saved.body.major).to.equal('Computer Science')
        expect(saved.body.skills).to.deep.equal(['Python', 'React'])
        expect(saved.body.workAuthorization).to.equal('U.S. citizen or permanent resident')
        const match = await agent.post('/api/matches/brightspace-software-intern').send({
            profile: { id: saved.body.id, revision: saved.body.revision },
        })
        expect(match).to.have.status(200)
        expect(match.body).to.include({ profileId: saved.body.id, profileRevision: saved.body.revision, score: 92 })
        expect(await agent.get('/api/resume/review')).to.have.status(404)
        profile = saved.body
    })

    it('rejects a stale review after the profile changes', async () => {
        const created = await agent.post('/api/resume/review')
        expect(created).to.have.status(200)
        const manual = await agent.post('/api/profile').send({ ...profile, school: 'Manual School' })
        expect(manual).to.have.status(200)
        const stale = await agent.post('/api/profile').send({
            ...manual.body,
            major: 'Design',
            resumeReview: {
                profileRevision: created.body.profileRevision,
                resumeUpdatedAt: created.body.resumeUpdatedAt,
            },
        })
        expect(stale).to.have.status(409)
        expect((await agent.get('/api/profile')).body.school).to.equal('Manual School')
        expect((await agent.get('/api/profile')).body.major).to.equal('Computer Science')
        profile = manual.body
    })

    it('drops the old review when the resume is replaced', async () => {
        const created = await agent.post('/api/resume/review')
        expect(created).to.have.status(200)
        const doc = await PDFDocument.create()
        const page = doc.addPage([360, 180])
        const font = await doc.embedFont(StandardFonts.Helvetica)
        page.drawText('Replacement resume text', { x: 36, y: 100, size: 16, font })
        const uploaded = await agent.post('/api/resume').attach('resume', Buffer.from(await doc.save()), {
            filename: 'replacement.pdf',
            contentType: 'application/pdf',
        })
        expect(uploaded).to.have.status(200)
        expect(await agent.get('/api/resume/review')).to.have.status(404)
        const stale = await agent.post('/api/profile').send({
            ...profile,
            major: 'Design',
            resumeReview: {
                profileRevision: created.body.profileRevision,
                resumeUpdatedAt: created.body.resumeUpdatedAt,
            },
        })
        expect(stale).to.have.status(409)
        expect((await agent.get('/api/profile')).body.major).to.equal(profile.major)
    })
})

describe('resume review grounding', () => {
    it('marks an unclear field for review and drops a missing field', async () => {
        setResumeProvider(async () => ({
            ...groundedReview(),
            major: { value: 'Computer Science', evidence: 'Computer Science', status: 'needs-review' },
            school: { value: 'Invented College', evidence: 'not on the page', status: 'found' },
        }))
        const review = await parseResumeText(resumeText)
        expect(review.major.status).to.equal('needs-review')
        expect(review.major.value).to.equal('Computer Science')
        expect(review.school).to.deep.equal({ value: '', evidence: '', status: 'needs-review' })
        setResumeProvider()
    })
})

describe('Gemini resume responses', () => {
    it('rejects a review that hits the output limit even if the returned JSON parses', async () => {
        const previousKey = process.env.GEMINI_API_KEY
        process.env.GEMINI_API_KEY = 'synthetic-test-key'
        const transport = mock.method(globalThis, 'fetch', async () => Response.json({
            candidates: [{
                finishReason: 'MAX_TOKENS',
                content: { parts: [{ text: JSON.stringify(groundedReview()) }] },
            }],
        }))
        try {
            await assert.rejects(() => parseResumeText(resumeText), {
                status: 422, message: /too long to review in full/i,
            })
            expect(transport.mock.callCount()).to.equal(1)
            const [, options] = transport.mock.calls[0].arguments
            expect(JSON.parse(options.body).generationConfig.maxOutputTokens).to.equal(4096)
        } finally {
            transport.mock.restore()
            if (previousKey === undefined) delete process.env.GEMINI_API_KEY
            else process.env.GEMINI_API_KEY = previousKey
        }
    })
})
