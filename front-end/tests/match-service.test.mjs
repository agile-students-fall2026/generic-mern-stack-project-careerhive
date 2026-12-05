import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { createServer } from 'vite'

import app from '../../back-end/test-support/app.js'
import { mockJobCollection } from '../../back-end/test-support/job-catalog.js'


const profile = JSON.parse(readFileSync(new URL('../mocks/profile.json', import.meta.url)))
let server, backend, baseURL, cookie
const backendRequests = []
let database
before(async () => {
  database = mockJobCollection()
  backend = app.listen(0, '127.0.0.1')
  backend.on('request', request => backendRequests.push(request.method + ' ' + request.originalUrl))
  await once(backend, 'listening')
  server = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)),
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': `http://127.0.0.1:${backend.address().port}` } }, logLevel: 'silent' })
  await server.listen()
  baseURL = `http://127.0.0.1:${server.httpServer.address().port}`
  const accounts = JSON.parse(readFileSync(new URL('../../back-end/data/accounts.json', import.meta.url)))
  const login = await fetch(baseURL + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(accounts[0]) })
  assert.equal(login.status, 200)
  cookie = login.headers.get('set-cookie').split(';')[0]
  backendRequests.length = 0
})
after(async () => {
  await server?.close()
  if (backend) await new Promise(resolve => backend.close(resolve))
  database?.restore()
})
async function request(saved, job = 'brightspace-software-intern') {
  return fetch(`${baseURL}/api/matches/${job}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ profile: saved }) })
}

test('Vite proxies profile-aware POST and legacy GET matches to Express', async () => {
  const initial = await request(profile)
  assert.equal(initial.status, 200)
  const data = await initial.json()
  assert.equal(data.jobId, 'brightspace-software-intern')
  assert.equal(data.profileId, profile.id)
  assert.equal(data.profileRevision, 1)
  assert.equal(data.score, 92)
  assert.deepEqual(data.missingSkills, ['Git'])
  const unchanged = await request({ ...profile, skills: ['Git'] })
  assert.equal(unchanged.status, 200)
  assert.deepEqual(await unchanged.json(), data)
  const legacy = await fetch(`${baseURL}/api/matches/brightspace-software-intern`)
  assert.equal(legacy.status, 200)
  assert.equal((await legacy.json()).score, 92)
  assert.deepEqual(backendRequests, [...Array(2).fill('POST /api/matches/brightspace-software-intern'),
    'GET /api/matches/brightspace-software-intern'])
})

test('Express rejects a foreign profile identity or stale match revision', async () => {
  for (const [identity, status] of [[{ id: 'other-user', revision: profile.revision }, 400],
    [{ id: profile.id, revision: -1 }, 400], [{ id: profile.id, revision: profile.revision + 1 }, 409]]) {
    const result = await request(identity)
    assert.equal(result.status, status)
    assert.equal(typeof (await result.json()).error, 'string')
  }
})

test('missing jobs remain JSON 404 and malformed bodies fail without crashing the mock host', async () => {
  const missing = await request(profile, 'not-a-job')
  assert.equal(missing.status, 404)
  assert.equal(typeof (await missing.json()).error, 'string')
  const broken = await fetch(`${baseURL}/api/matches/brightspace-software-intern`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })
  assert.equal(broken.status, 400)
  assert.equal((await request(profile)).status, 200)
})

for (const body of [null, [], { profile: null }]) {
  test(`mock match rejects an invalid JSON body ${JSON.stringify(body)}`, async () => {
    const result = await fetch(`${baseURL}/api/matches/brightspace-software-intern`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal(result.status, 400)
  })
}


test('every listed job supplies analysis for the signed-in profile', async () => {
  const jobs = JSON.parse(readFileSync(new URL('../../back-end/data/jobs.json', import.meta.url)))
  assert.ok(jobs.length > 1)
  for (const job of jobs) {
    const initial = await request(profile, job.id)
    assert.equal(initial.status, 200, `Missing match for ${job.id}`)
    const data = await initial.json()
    assert.equal(data.jobId, job.id)
    assert.equal(data.profileId, profile.id)
    assert.equal(data.profileRevision, profile.revision)
    assert.ok(Number.isFinite(data.score) && data.score >= 0 && data.score <= 100)
    assert.ok(typeof data.summary === 'string' && data.summary.trim())
    for (const field of ['fitExplanation', 'missingSkills', 'keyQualifications']) {
      assert.ok(Array.isArray(data[field]) && data[field].every(item => typeof item === 'string' && item.trim()), `${job.id}: ${field}`)
    }
    assert.deepEqual(data.keyQualifications, job.id === 'brightspace-software-intern'
      ? ['Pursuing a Computer Science degree.'] : job.requirements)
  }
})
