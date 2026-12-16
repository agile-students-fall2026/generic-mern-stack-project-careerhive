import { use, expect } from 'chai'
import { default as chaiHttp, request } from 'chai-http'
import mongoose from 'mongoose'

import app from '../test-support/app.js'
import Application from '../models/Application.js'
import { connectDatabase, disconnectDatabase } from '../db.js'
import { jobs, mockJobCollection } from '../test-support/job-catalog.js'

use(chaiHttp)

const email = 'tracker-a@example.test'
const otherEmail = 'tracker-b@example.test'

describe('application routes when signed out', () => {
  it('returns an empty tracker', async () => {
    const res = await request.execute(app).get('/api/applications')
    expect(res).to.have.status(200)
    expect(res.headers['cache-control']).to.equal('no-store')
    expect(res.body).to.deep.equal([])
  })

  it('does not save a job', async () => {
    const res = await request.execute(app).post('/api/applications').send({ jobId: jobs[0].id })
    expect(res).to.have.status(401)
  })

  it('rejects other methods', async () => {
    const res = await request.execute(app).put('/api/applications')
    expect(res).to.have.status(405)
    expect(res.headers.allow).to.equal('GET, POST')
  })

  it('rejects malformed application identifiers', async () => {
    for (const method of ['get', 'post', 'patch', 'delete']) {
      for (const id of ['%ZZ', '%E0%A4%A']) {
        const res = await request.execute(app)[method]('/api/applications/' + id)
        expect(res).to.have.status(400)
        expect(res).to.be.json
        expect(res.headers['cache-control']).to.equal('no-store')
        expect(res.body).to.deep.equal({ error: 'Invalid application identifier' })
      }
    }
  })
})

describe('stored applications', function () {
  this.timeout(20000)
  let agent
  let other
  let catalog

  before(async () => {
    await connectDatabase({ test: true })
    await Application.deleteMany({ ownerEmail: { $in: [email, otherEmail] } })
    catalog = mockJobCollection()
    agent = request.agent(app)
    other = request.agent(app)
    const first = await agent.post('/api/signup').send({ name: 'Tracker A', email, password: 'demo-password' })
    const second = await other.post('/api/signup').send({ name: 'Tracker B', email: otherEmail, password: 'demo-password' })
    expect(first).to.have.status(201)
    expect(second).to.have.status(201)
  })

  after(async () => {
    catalog?.restore()
    if (mongoose.connection.readyState === 1) {
      await Application.deleteMany({ ownerEmail: { $in: [email, otherEmail] } })
      await disconnectDatabase()
    }
    agent?.close()
    other?.close()
  })

  it('saves a job and reads it back for the same account only', async () => {
    const created = await agent.post('/api/applications')
      .send({ jobId: jobs[0].id, stage: 'Preparing', note: 'Test application' })
    expect(created).to.have.status(201)
    expect(created.body).to.include({ jobId: jobs[0].id, stage: 'Preparing', note: 'Test application' })
    expect(created.body.history).to.have.length(1)
    expect(created.body).to.not.have.property('ownerEmail')

    const list = await agent.get('/api/applications')
    expect(list.body).to.deep.equal([created.body])

    const one = await agent.get('/api/applications/' + created.body.id)
    expect(one).to.have.status(200)
    expect(one.body).to.deep.equal(created.body)

    const otherList = await other.get('/api/applications')
    expect(otherList.body).to.deep.equal([])
    const otherOne = await other.get('/api/applications/' + created.body.id)
    expect(otherOne).to.have.status(404)
  })

  it('retains listing details and notes after the job leaves the catalog', async () => {
    const job = catalog.catalog[2]
    const created = await agent.post('/api/applications')
      .send({ jobId: job.id, stage: 'Applied', note: 'Keep this note' })
    expect(created).to.have.status(201)
    const path = '/api/applications/' + created.body.id
    catalog.catalog.splice(2, 1)
    try {
      const missingJob = await agent.get('/api/jobs/' + job.id)
      expect(missingJob).to.have.status(404)
      const reloaded = await agent.get(path)
      expect(reloaded.body).to.deep.equal(created.body)
      expect(reloaded.body.listing).to.deep.equal({
        title: job.title, company: job.company,
        applicationUrl: job.applicationUrl, deadline: job.deadline,
      })
      expect(reloaded.body.note).to.equal('Keep this note')
    } finally {
      catalog.catalog.splice(2, 0, job)
      await agent.delete(path)
    }
  })

  it('rejects a duplicate job and an unknown job', async () => {
    const duplicate = await agent.post('/api/applications').send({ jobId: jobs[0].id })
    expect(duplicate).to.have.status(409)
    const unknown = await agent.post('/api/applications').send({ jobId: 'unknown-job' })
    expect(unknown).to.have.status(400)
  })

  it('saves stage history and notes, then removes the job', async () => {
    const created = await agent.post('/api/applications').send({ jobId: jobs[1].id })
    const id = created.body.id

    const updated = await agent.post('/api/applications/' + id).send({ stage: 'Applied' })
    expect(updated).to.have.status(200)
    expect(updated.body.stage).to.equal('Applied')
    expect(updated.body.history.map(item => item.stage)).to.deep.equal(['Saved', 'Applied'])

    const noted = await agent.patch('/api/applications/' + id).send({ note: 'Updated note' })
    expect(noted.body.note).to.equal('Updated note')
    expect(noted.body.history).to.have.length(2)

    const saved = await Application.findOne({ id }).lean()
    expect(saved.stage).to.equal('Applied')
    expect(saved.note).to.equal('Updated note')

    const otherUpdate = await other.patch('/api/applications/' + id).send({ stage: 'Offer' })
    expect(otherUpdate).to.have.status(404)
    const otherRemove = await other.delete('/api/applications/' + id)
    expect(otherRemove).to.have.status(404)

    const invalid = await agent.patch('/api/applications/' + id).send({ stage: 'Hired' })
    expect(invalid).to.have.status(400)

    const removed = await agent.delete('/api/applications/' + id)
    expect(removed).to.have.status(204)
    const missing = await agent.get('/api/applications/' + id)
    expect(missing).to.have.status(404)
  })
})