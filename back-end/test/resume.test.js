import { use, expect } from 'chai'
import { default as chaiHttp, request } from 'chai-http'
import mongoose from 'mongoose'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import app from '../test-support/app.js'
import Profile from '../models/Profile.js'
import Resume from '../models/Resume.js'
import { connectDatabase, disconnectDatabase } from '../db.js'

use(chaiHttp)

const email = 'resume-a@example.test'
const otherEmail = 'resume-b@example.test'

async function pdfWithText(text) {
    const doc = await PDFDocument.create()
    const page = doc.addPage([360, 180])
    const font = await doc.embedFont(StandardFonts.Helvetica)
    if (text) page.drawText(text, { x: 36, y: 100, size: 16, font })
    return Buffer.from(await doc.save())
}

function upload(agent, buffer, { filename = 'resume.pdf', contentType = 'application/pdf' } = {}) {
    return agent.post('/api/resume').attach('resume', buffer, { filename, contentType })
}

describe('resume routes when signed out', () => {
    it('does not show a resume', async () => {
        const res = await request.execute(app).get('/api/resume')
        expect(res).to.have.status(401)
        expect(res.headers['cache-control']).to.equal('no-store')
    })

    it('does not accept an upload', async () => {
        const res = await upload(request.execute(app), await pdfWithText('Hello resume text'))
        expect(res).to.have.status(401)
    })
})

describe('stored resumes', function () {
    this.timeout(20000)
    let agent
    let other
    let profile

    before(async () => {
        await connectDatabase({ test: true })
        await Resume.deleteMany({ ownerEmail: { $in: [email, otherEmail] } })
        await Profile.deleteMany({ accountEmail: { $in: [email, otherEmail] } })
        agent = request.agent(app)
        other = request.agent(app)
        const first = await agent.post('/api/signup').send({ name: 'Resume A', email, password: 'demo-password' })
        const second = await other.post('/api/signup').send({ name: 'Resume B', email: otherEmail, password: 'demo-password' })
        expect(first).to.have.status(201)
        expect(second).to.have.status(201)
        const saved = await agent.post('/api/profile').send({ ...first.body.profile, major: 'Information Systems' })
        expect(saved).to.have.status(200)
        profile = saved.body
    })

    after(async () => {
        if (mongoose.connection.readyState === 1) {
            await Resume.deleteMany({ ownerEmail: { $in: [email, otherEmail] } })
            await Profile.deleteMany({ accountEmail: { $in: [email, otherEmail] } })
            await disconnectDatabase()
        }
        agent?.close()
        other?.close()
    })

    it('stores extracted text for the owner and hides it from the response and the other account', async () => {
        const created = await upload(agent, await pdfWithText('Hello resume text'), { filename: 'summer-resume.pdf' })
        expect(created).to.have.status(200)
        expect(created.body).to.include({ filename: 'summer-resume.pdf', status: 'active' })
        expect(created.body).to.not.have.property('text')
        expect(created.body).to.not.have.property('ownerEmail')

        const stored = await Resume.findOne({ ownerEmail: email }).lean()
        expect(stored.text).to.equal('Hello resume text')
        expect(stored.filename).to.equal('summer-resume.pdf')
        expect(stored.status).to.equal('active')

        const visible = await agent.get('/api/resume')
        expect(visible).to.have.status(200)
        expect(visible.body).to.deep.equal(created.body)
        expect(await other.get('/api/resume')).to.have.status(404)
        expect((await agent.get('/api/profile')).body).to.deep.equal(profile)
    })

    it('replaces the active resume and keeps the previous one when extraction fails', async () => {
        const previous = await Resume.findOne({ ownerEmail: email }).lean()
        const replaced = await upload(agent, await pdfWithText('Updated resume text'), { filename: 'updated-resume.pdf' })
        expect(replaced).to.have.status(200)
        expect(replaced.body.filename).to.equal('updated-resume.pdf')
        expect(replaced.body.id).to.equal(previous.id)

        const rejected = [
            upload(agent, Buffer.from('%PDF-1.7\nnot a pdf'), { filename: 'broken.pdf' }),
            upload(agent, Buffer.from('%PDF-1.4\n/Encrypt 2 0 R\n%%EOF'), { filename: 'locked.pdf' }),
            upload(agent, await pdfWithText(''), { filename: 'scan.pdf' }),
            upload(agent, await pdfWithText('Wrong type'), { filename: 'notes.txt', contentType: 'text/plain' }),
            upload(agent, Buffer.from('not a pdf'), { filename: 'plain.pdf' }),
            upload(agent, Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(5 * 1024 * 1024)]), { filename: 'large.pdf' }),
        ]
        const results = await Promise.all(rejected)
        expect(results.map((res) => res.status)).to.deep.equal([400, 400, 400, 400, 400, 400])
        expect(results.map((res) => res.body.error)).to.deep.equal([
            'This PDF could not be read. Upload a text-based PDF that is not damaged.',
            'This PDF is password-protected. Remove the password and try again.',
            'This PDF has no selectable text. Upload a text-based PDF, not a scan.',
            'Upload a PDF file.',
            'This file is not a valid PDF.',
            'Resume PDF must be 5 MB or smaller.',
        ])

        const stored = await Resume.findOne({ ownerEmail: email }).lean()
        expect(stored.text).to.equal('Updated resume text')
        expect(stored.filename).to.equal('updated-resume.pdf')
        expect((await agent.get('/api/profile')).body).to.deep.equal(profile)
        expect(await Resume.findOne({ ownerEmail: otherEmail })).to.equal(null)
    })
})
