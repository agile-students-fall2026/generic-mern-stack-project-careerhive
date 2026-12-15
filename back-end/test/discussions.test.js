import { readFileSync } from 'node:fs'
import { use, expect } from 'chai'
import { default as chaiHttp, request } from 'chai-http'

import app from '../test-support/app.js'
import { mockJobCollection } from '../test-support/job-catalog.js'


use(chaiHttp)

const discussions = JSON.parse(
  readFileSync(new URL('../data/discussions.json', import.meta.url), 'utf8')
).map(post => post.anonymous
  ? { ...post, author: 'Anonymous' }
  : post
)

describe('discussion routes', () => {
  let database
  before(() => { database = mockJobCollection() })
  after(() => database.restore())

  it('returns all discussions', async () => {
    const res = await request.execute(app).get('/api/discussions')

    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal(discussions)
    expect(res.headers['cache-control']).to.equal('no-store')
  })

  it('filters discussions by job ID', async () => {
    const jobId = discussions[0].jobId

    const res = await request.execute(app)
      .get('/api/discussions/' + encodeURIComponent(jobId))

    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal(
      discussions.filter(item => item.jobId === jobId)
    )
  })

  it('returns an empty array for an unknown job', async () => {
    const res = await request.execute(app)
      .get('/api/discussions/missing-job')

    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal([])
  })

  it('rejects unsupported methods', async () => {
    const res = await request.execute(app)
      .post('/api/discussions')

    expect(res).to.have.status(405)
    expect(res.headers.allow).to.equal('GET')
  })

  it('rejects malformed job identifiers', async () => {
    const res = await request.execute(app)
      .get('/api/discussions/%ZZ')

    expect(res).to.have.status(400)
    expect(res.body).to.deep.equal({
      error: 'Invalid job identifier',
    })
  })

  it('posts with server-owned identity and returns newest-first job and startup reads', async () => {
    const agent = request.agent(app)
    try {
      const accounts = JSON.parse(readFileSync(new URL('../data/accounts.json', import.meta.url)))
      const login = await agent.post('/api/login').send(accounts[0])
      const jobId = discussions[0].jobId
      const path = '/api/discussions/' + jobId
      for (const anonymous of [false, true]) {
        const res = await agent.post(path).send({ topic: 'Update', body: '  A new update.  ', anonymous, author: 'Forged author' })
        expect(res).to.have.status(201)
        expect(res.body).to.include({ jobId, topic: 'Update', body: 'A new update.', anonymous })
        expect(res.body.id).to.be.a('string')
        expect(Number.isNaN(Date.parse(res.body.createdAt))).to.equal(false)
        expect(res.body.author).to.equal(anonymous ? 'Anonymous' : login.body.profile.name)
        const selected = await agent.get(path)
        expect(selected.body[0]).to.deep.equal(res.body)
        expect(selected.body.every(post => post.jobId === jobId)).to.equal(true)
        const all = await agent.get('/api/discussions')
        expect(all.body).to.deep.include(res.body)
      }
    } finally { agent.close() }
  })

  it('rejects unauthenticated, invalid and malformed posts without adding records', async () => {
    const path = '/api/discussions/' + discussions[0].jobId
    const input = { topic: 'Interview', body: 'An update', anonymous: false }
    expect((await request.execute(app).post(path).send(input)).status).to.equal(401)
    const agent = request.agent(app)
    try {
      const accounts = JSON.parse(readFileSync(new URL('../data/accounts.json', import.meta.url)))
      await agent.post('/api/login').send(accounts[0])
      const before = (await agent.get('/api/discussions')).body
      for (const change of [{ topic: 'Other' }, { body: ' ' }, { body: 42 }, { anonymous: 'false' }]) {
        expect((await agent.post(path).send({ ...input, ...change })).status).to.equal(400)
      }
      expect((await agent.post('/api/discussions/missing-job').send(input)).status).to.equal(404)
      const malformed = await agent.post(path).set('Content-Type', 'application/json').send('{')
      expect(malformed).to.have.status(400)
      expect(malformed).to.be.json
      const unsupported = await agent.patch(path).send(input)
      expect(unsupported).to.have.status(405)
      expect(unsupported.headers.allow).to.equal('GET, POST')
      expect((await agent.get('/api/discussions')).body).to.deep.equal(before)
    } finally { agent.close() }
  })


  it('filters discussions by topic and job together', async () => {
    const jobId = discussions[0].jobId

    const res = await request.execute(app)
      .get('/api/discussions/' + jobId + '?topic=Interview')

    expect(res).to.have.status(200)

    expect(res.body).to.deep.equal(
      discussions.filter(post =>
        post.jobId === jobId &&
        post.topic === 'Interview'
      )
    )

    const invalid = await request.execute(app)
      .get('/api/discussions?topic=Unknown')

    expect(invalid).to.have.status(400)
  })

  it('never exposes private author identity in anonymous responses', async () => {
    const agent = request.agent(app)

    try {
      const accounts = JSON.parse(
        readFileSync(new URL('../data/accounts.json', import.meta.url))
      )

      await agent.post('/api/login').send(accounts[0])

      const path = '/api/discussions/' + discussions[0].jobId

      const result = await agent.post(path).send({
        topic: 'Update',
        body: 'Anonymous privacy check',
        anonymous: true,
        author: 'Forged name',
        authorAccountId: 'forged-account',
        requestId: 'privacy-check',
      })

      expect(result).to.have.status(201)
      expect(result.body.author).to.equal('Anonymous')

      const fields = [
        'id',
        'jobId',
        'topic',
        'body',
        'anonymous',
        'author',
        'createdAt',
        'mine',
      ]

      expect(Object.keys(result.body))
        .to.have.members(fields)

      const all = await agent.get('/api/discussions')

      const stored = all.body.find(
        post => post.id === result.body.id
      )

      expect(stored).to.deep.equal(result.body)
      expect(Object.keys(stored)).to.have.members(fields)

      const signedOut = await request.execute(app).get('/api/discussions')
      const publicPost = signedOut.body.find(post => post.id === result.body.id)

      expect(Object.keys(publicPost))
        .to.have.members(fields.filter(field => field !== 'mine'))

    } finally {
      agent.close()
    }
  })

  it('retries the same discussion request without creating duplicates', async () => {
    const agent = request.agent(app)

    try {
      const accounts = JSON.parse(
        readFileSync(new URL('../data/accounts.json', import.meta.url))
      )

      await agent.post('/api/login').send(accounts[0])

      const path = '/api/discussions/' + discussions[0].jobId

      const input = {
        topic: 'Assessment',
        body: 'Retry verification',
        anonymous: false,
        requestId: 'retry-check',
      }

      const before = (await agent.get(path)).body.length

      const first = await agent.post(path).send(input)
      const second = await agent.post(path).send(input)

      expect(first).to.have.status(201)
      expect(second).to.have.status(201)
      expect(second.body).to.deep.equal(first.body)

      expect((await agent.get(path)).body.length)
        .to.equal(before + 1)

      const conflict = await agent.post(path).send({
        ...input,
        body: 'Different content',
      })

      expect(conflict).to.have.status(409)

      expect((await agent.get(path)).body.length)
        .to.equal(before + 1)

    } finally {
      agent.close()
    }
  })

  it('returns an error when discussion storage is unavailable', async () => {
    const agent = request.agent(app)
    const original = app.locals.discussionStore

    try {
      const accounts = JSON.parse(
        readFileSync(new URL('../data/accounts.json', import.meta.url))
      )

      await agent.post('/api/login').send(accounts[0])

      const before = (await agent.get('/api/discussions')).body

      app.locals.discussionStore = {
        async list() {
          throw new Error('Database unavailable')
        },

        async create() {
          throw new Error('Database unavailable')
        },
      }

      expect(await agent.get('/api/discussions'))
        .to.have.status(503)

      const failed = await agent.post(
        '/api/discussions/' + discussions[0].jobId
      ).send({
        topic: 'Interview',
        body: 'Failed write',
        anonymous: false,
      })

      expect(failed).to.have.status(503)

      app.locals.discussionStore = original

      const after = (await agent.get('/api/discussions')).body

      expect(after).to.deep.equal(before)

    } finally {
      app.locals.discussionStore = original
      agent.close()
    }
  })

  it('lets only the author edit and delete a post', async () => {
    const author = request.agent(app)
    const other = request.agent(app)

    try {
      const accounts = JSON.parse(
        readFileSync(new URL('../data/accounts.json', import.meta.url))
      )

      await author.post('/api/login').send(accounts[0])
      const signup = await other.post('/api/signup').send({
        name: 'Other Poster',
        email: 'other-poster@example.test',
        password: accounts[0].password,
      })
      expect(signup).to.have.status(201)

      const path = '/api/discussions/' + discussions[0].jobId
      const created = await author.post(path).send({
        topic: 'Interview',
        body: 'Before the edit',
        anonymous: true,
      })
      const postPath = path + '/' + created.body.id
      const change = { topic: 'Update', body: '  After the edit  ' }
      const stored = async () =>
        (await author.get(path)).body.find(post => post.id === created.body.id)

      for (const [client, status] of [[request.execute(app), 401], [other, 403]]) {
        expect(await client.patch(postPath).send(change)).to.have.status(status)
      }
      expect(await request.execute(app).delete(postPath)).to.have.status(401)
      expect(await other.delete(postPath)).to.have.status(403)
      expect(await stored()).to.deep.equal(created.body)

      expect(await author.patch(path + '/' + discussions[0].id).send(change)).to.have.status(403)
      expect(await author.delete(path + '/' + discussions[0].id)).to.have.status(403)
      expect(await author.patch(path + '/missing-post').send(change)).to.have.status(404)

      for (const method of ['patch', 'delete']) {
        const badLink = await author[method](path + '/%ZZ').send(change)
        expect(badLink).to.have.status(400)
        expect(badLink).to.be.json
        expect(badLink.body).to.deep.equal({ error: 'Invalid discussion link.' })
      }

      for (const invalid of [{ topic: 'Other' }, { body: ' ' }, { body: 42 }]) {
        expect(await author.patch(postPath).send({ ...change, ...invalid })).to.have.status(400)
      }

      const edited = await author.patch(postPath).send(change)
      expect(edited).to.have.status(200)
      expect(edited.body).to.deep.equal({
        ...created.body,
        topic: 'Update',
        body: 'After the edit',
      })
      expect(edited.body.author).to.equal('Anonymous')
      expect(await stored()).to.deep.equal(edited.body)

      expect(await author.delete(postPath)).to.have.status(204)
      expect(await stored()).to.equal(undefined)
      expect(await author.delete(postPath)).to.have.status(404)
    } finally {
      author.close()
      other.close()
    }
  })

  it('keeps retry protection after a post is edited or deleted', async () => {
    const agent = request.agent(app)

    try {
      const accounts = JSON.parse(
        readFileSync(new URL('../data/accounts.json', import.meta.url))
      )

      await agent.post('/api/login').send(accounts[0])

      const path = '/api/discussions/' + discussions[0].jobId
      const input = { topic: 'Interview', body: 'Retry after change', anonymous: false, requestId: 'retry-after-change' }
      const created = (await agent.post(path).send(input)).body
      const postPath = path + '/' + created.id

      const edited = (await agent.patch(postPath).send({ topic: 'Update', body: 'Edited text' })).body
      const retryAfterEdit = await agent.post(path).send(input)
      expect(retryAfterEdit).to.have.status(201)
      expect(retryAfterEdit.body).to.deep.equal(edited)

      expect(await agent.post(path).send({ ...input, body: 'Edited text' })).to.have.status(409)

      expect(await agent.delete(postPath)).to.have.status(204)
      const before = (await agent.get(path)).body
      const retryAfterDelete = await agent.post(path).send(input)
      expect(retryAfterDelete).to.have.status(410)
      expect(retryAfterDelete.body).to.deep.equal({ error: 'This post was deleted.' })
      expect((await agent.get(path)).body).to.deep.equal(before)
      expect(before.some(post => post.id === created.id)).to.equal(false)
    } finally {
      agent.close()
    }
  })
})
