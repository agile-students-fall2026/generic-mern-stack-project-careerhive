import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  connectDatabase,
  disconnectDatabase,
} from '../db.js'

const runId = randomUUID()
const jobId = 'brightspace-software-intern'

const account = {
  name: 'Discussion Test User',
  email: `discussion-${runId}@example.test`,
  password: 'integration-' + randomUUID(),
}

const namedInput = {
  topic: 'Interview',
  body: 'Named discussion ' + runId,
  anonymous: false,
  requestId: runId + '-named',
}

const anonymousInput = {
  topic: 'Sponsorship',
  body: 'Anonymous discussion ' + runId,
  anonymous: true,
  requestId: runId + '-anonymous',
}

const ownerFields = [
  'id',
  'jobId',
  'topic',
  'body',
  'anonymous',
  'author',
  'createdAt',
  'mine',
].sort()

let database
let server
let origin
let phase = 'Database connection'

async function startServer() {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: '0',
      PASSWORD_RESET_DEMO: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let output = ''

  const finished = new Promise(resolve => {
    child.once('close', code => resolve(code))
  })

  server = { child, finished, output: () => output }

  child.stderr.resume()

  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Server startup timed out.'))
    }, 30000)

    function failed() {
      clearTimeout(timer)
      reject(new Error('Test server startup failed.'))
    }

    child.once('error', failed)
    child.once('close', failed)

    child.stdout.on('data', chunk => {
      output += chunk.toString()

      const match = output.match(
        /Server running on port: (\d+)/
      )

      if (match) {
        clearTimeout(timer)
        resolve(Number(match[1]))
      }
    })
  })

  origin = 'http://127.0.0.1:' + port
}

async function stopServer() {
  if (!server) return

  const current = server
  server = undefined

  const timer = setTimeout(() => {
    current.child.kill('SIGKILL')
  }, 10000)

  try {
    current.child.kill('SIGTERM')

    assert.equal(await current.finished, 0)

    assert.match(
      current.output(),
      /MongoDB connection closed/
    )
  } finally {
    clearTimeout(timer)
  }
}

async function send(path, body, cookie) {
  const response = await fetch(origin + '/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie.split(';')[0] } : {}),
    },
    body: body === undefined
      ? undefined
      : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })

  return {
    status: response.status,
    data: await response.json(),
    cookie: response.headers.get('set-cookie'),
  }
}

try {
  const connection = await connectDatabase({ test: true })

  assert.equal(
    connection.name,
    process.env.MONGODB_TEST_DB_NAME
  )

  database = connection.db

  assert.ok(await database.collection('jobs').findOne({
    id: jobId,
  }))

  const posts = database.collection('discussions')

  console.log('PASS: Connected to isolated test database')

  phase = 'Express startup'
  await startServer()

  phase = 'Account authentication'

  const signup = await send('signup', account)

  assert.equal(signup.status, 201)
  assert.ok(signup.cookie)

  const savedAccount = await database
    .collection('accounts')
    .findOne({ email: account.email })

  assert.ok(savedAccount)

  const path = 'discussions/' + jobId

  const unauthorized = await send(path, namedInput)

  assert.equal(unauthorized.status, 401)

  console.log('PASS: Unauthenticated posting rejected')

  phase = 'Named discussion'

  const named = await send(path, {
    ...namedInput,
    author: 'Forged name',
    authorAccountId: 'forged-account',
  }, signup.cookie)

  assert.equal(named.status, 201)
  assert.equal(named.data.author, account.name)
  assert.deepEqual(
    Object.keys(named.data).sort(),
    ownerFields
  )

  const storedNamed = await posts.findOne({
    id: named.data.id,
  })

  assert.ok(storedNamed)

  assert.equal(
    String(storedNamed.authorAccountId),
    String(savedAccount._id)
  )

  assert.equal(
    storedNamed.createdAt.toISOString(),
    named.data.createdAt
  )

  console.log('PASS: Named post stored with authenticated identity')

  phase = 'Anonymous discussion and duplicate protection'

  const [anonymous, retry] = await Promise.all([
    send(path, anonymousInput, signup.cookie),
    send(path, anonymousInput, signup.cookie),
  ])

  assert.equal(anonymous.status, 201)
  assert.equal(retry.status, 201)
  assert.deepEqual(retry.data, anonymous.data)

  assert.equal(anonymous.data.author, 'Anonymous')

  assert.deepEqual(
    Object.keys(anonymous.data).sort(),
    ownerFields
  )

  const storedAnonymous = await posts.findOne({
    id: anonymous.data.id,
  })

  assert.ok(storedAnonymous)

  assert.equal(
    String(storedAnonymous.authorAccountId),
    String(savedAccount._id)
  )

  assert.equal(await posts.countDocuments({
    authorAccountId: savedAccount._id,
    requestId: anonymousInput.requestId,
  }), 1)

  console.log('PASS: Anonymous author identity is private')
  console.log('PASS: Concurrent retries create only one post')

  phase = 'Conflicting request'

  const conflict = await send(path, {
    ...anonymousInput,
    body: 'Different content',
  }, signup.cookie)

  assert.equal(conflict.status, 409)

  console.log('PASS: Conflicting request ID rejected')

  phase = 'Job and topic filtering'

  const filtered = await send(
    path + '?topic=Sponsorship'
  )

  assert.equal(filtered.status, 200)

  assert.ok(filtered.data.every(post =>
    post.jobId === jobId &&
    post.topic === 'Sponsorship'
  ))

  assert.ok(filtered.data.some(post =>
    post.id === anonymous.data.id
  ))

  const invalid = await send(
    'discussions?topic=Invalid'
  )

  assert.equal(invalid.status, 400)

  console.log('PASS: Job and topic filtering works')

  phase = 'Express restart'

  await stopServer()
  await startServer()

  console.log('PASS: Express restarted successfully')

  phase = 'Discussion persistence after restart'

  const restored = await send(path)

  assert.equal(restored.status, 200)

  const publicPosts = [named.data, anonymous.data].map(post => {
    const publicPost = { ...post }
    delete publicPost.mine
    return publicPost
  })

  for (const original of publicPosts) {
    const found = restored.data.find(
      post => post.id === original.id
    )

    assert.deepEqual(found, original)
  }

  const all = await send('discussions')

  assert.equal(all.status, 200)

  for (const original of publicPosts) {
    assert.deepEqual(
      all.data.find(post => post.id === original.id),
      original
    )
  }

  console.log('PASS: Both posts survived server restart')
  console.log('PASS: Public responses preserve anonymous privacy')

  phase = 'Retry after restart'

  const login = await send('login', account)

  assert.equal(login.status, 200)

  const repeated = await send(
    path,
    anonymousInput,
    login.cookie
  )

  assert.equal(repeated.status, 201)
  assert.deepEqual(repeated.data, anonymous.data)

  console.log('PASS: Duplicate protection survives restart')

} catch {
  console.error(`FAIL: ${phase}`)
  process.exitCode = 1

} finally {
  try {
    await stopServer()
    console.log('PASS: Server shutdown completed')
  } catch {
    console.error('FAIL: Server shutdown')
    process.exitCode = 1
  }

  try {
    if (database) {
      const owner = await database.collection('accounts')
        .findOne({ email: account.email })

      if (owner) {
        await database.collection('discussions').deleteMany({
          authorAccountId: owner._id,
          requestId: {
            $in: [
              namedInput.requestId,
              anonymousInput.requestId,
            ],
          },
        })

        await database.collection('profiles').deleteMany({
          accountEmail: account.email,
        })

        await database.collection('accounts').deleteOne({
          _id: owner._id,
        })
      }

      console.log('PASS: Temporary test records cleaned up')
    }
  } catch {
    console.error('FAIL: Test cleanup')
    process.exitCode = 1
  }

  try {
    await disconnectDatabase()
    console.log('PASS: MongoDB connection closed')
  } catch {
    console.error('FAIL: Database shutdown')
    process.exitCode = 1
  }
}
