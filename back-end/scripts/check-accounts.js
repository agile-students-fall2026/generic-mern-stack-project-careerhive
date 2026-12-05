import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import jwt from 'jsonwebtoken'
import { connectDatabase, disconnectDatabase } from '../db.js'
import { verifySession } from '../tokens.js'

const runId = randomUUID()

const first = {
  name: 'Account A',
  email: `auth172-${runId}-a@example.test`,
  password: 'integration-' + randomUUID(),
}

const second = {
  name: 'Account B',
  email: `auth172-${runId}-b@example.test`,
  password: 'integration-' + randomUUID(),
}

const emails = [first.email, second.email]

let server
let origin
let collection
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
      reject(new Error('Server startup failed.'))
    }

    child.once('error', failed)
    child.once('close', failed)

    child.stdout.on('data', chunk => {
      output += chunk.toString()

      const match = output.match(/Server running on port: (\d+)/)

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
    assert.match(current.output(), /MongoDB connection closed/)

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
    body: body === undefined ? undefined : JSON.stringify(body),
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

  assert.equal(connection.name, process.env.MONGODB_TEST_DB_NAME)

  collection = connection.db.collection('accounts')

  console.log('PASS: Connected to isolated test database')

  phase = 'Express startup'
  await startServer()

  phase = 'Account signup'

  const a = await send('signup', first)
  const b = await send('signup', second)

  assert.equal(a.status, 201)
  assert.equal(b.status, 201)
  assert.notEqual(a.data.profile.id, b.data.profile.id)
  assert.match(a.cookie, /HttpOnly/i)
  assert.match(a.cookie, /SameSite=Lax/i)

  console.log('PASS: Two independent accounts created')

  phase = 'MongoDB password storage'

  const saved = await collection.findOne({ email: first.email })

  assert.ok(saved)
  assert.equal(saved.profileId, a.data.profile.id)
  assert.match(saved.passwordHash, /^[a-f0-9]{64}$/)
  assert.match(saved.passwordSalt, /^[a-f0-9]{32}$/)
  assert.equal(saved.password, undefined)
  assert.notEqual(saved.passwordHash, first.password)

  console.log('PASS: Accounts stored with hashed passwords')

  phase = 'Duplicate signup and incorrect password'

  const duplicate = await send('signup', {
    ...first,
    email: first.email.toUpperCase(),
  })

  assert.equal(duplicate.status, 409)

  const wrongPassword = await send('login', {
    ...first,
    password: 'incorrect-password',
  })

  assert.equal(wrongPassword.status, 401)

  console.log('PASS: Duplicate email and incorrect password rejected')

  phase = 'MongoDB unique index'

  const duplicateRecord = { ...saved }
  delete duplicateRecord._id

  await assert.rejects(
    () => collection.insertOne(duplicateRecord),
    error => error.code === 11000
  )

  console.log('PASS: MongoDB unique email index enforced')

  phase = 'JWT identity'

  const token = a.cookie.split(';')[0].split('=')[1]
  const claims = verifySession(token, process.env.JWT_SECRET)

  assert.ok(claims)
  assert.equal(claims.accountId, String(saved._id))

  const profileA = await send('profile', undefined, a.cookie)
  const profileB = await send('profile', undefined, b.cookie)

  assert.equal(profileA.data.email, first.email)
  assert.equal(profileB.data.email, second.email)

  console.log('PASS: JWT identifies the correct account')

  phase = 'Expired and invalid JWTs'

  const expiredToken = jwt.sign({}, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    subject: claims.accountId,
    jwtid: claims.jti,
    issuer: 'careerhive',
    audience: 'careerhive-web',
    expiresIn: -1,
  })

  for (const invalidToken of ['invalid-token', expiredToken]) {
    const result = await send(
      'profile',
      a.data.profile,
      'careerhive-session=' + invalidToken
    )

    assert.equal(result.status, 401)
  }

  console.log('PASS: Invalid and expired JWTs rejected')

  phase = 'Logout'

  const logout = await send('logout', {}, a.cookie)
  assert.equal(logout.status, 200)

  const revoked = await send('profile', a.data.profile, a.cookie)
  assert.equal(revoked.status, 401)

  console.log('PASS: Logout revokes the old JWT')

  phase = 'Express restart'

  await stopServer()
  await startServer()

  console.log('PASS: Express restarted successfully')

  phase = 'Account persistence after restart'

  const loginA = await send('login', first)
  const loginB = await send('login', second)

  assert.equal(loginA.status, 200)
  assert.equal(loginB.status, 200)

  assert.equal(loginA.data.profile.id, a.data.profile.id)
  assert.equal(loginB.data.profile.id, b.data.profile.id)

  assert.equal(loginA.data.profile.email, first.email)
  assert.equal(loginB.data.profile.email, second.email)

  console.log('PASS: Both accounts can log in after restart')
  console.log('PASS: Account identities remain stable')

  phase = 'Revoked JWT after restart'

  const oldSession = await send('profile', a.data.profile, a.cookie)
  assert.equal(oldSession.status, 401)

  console.log('PASS: Revoked JWT remains invalid after restart')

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
    if (collection) {
      await collection.deleteMany({ email: { $in: emails } })
      console.log('PASS: Temporary test accounts cleaned up')
    }
  } catch {
    console.error('FAIL: Test account cleanup')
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
