
import express from 'express'
import { readFileSync } from 'node:fs'
import {
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto'
import {
  requireJwtSecret,
  signSession,
  verifySession,
  SESSION_LIFETIME_SECONDS,
} from './tokens.js'
import { loadStoredProfile } from './profileStore.js'

const demo = JSON.parse(
  readFileSync(new URL('./data/profile.json', import.meta.url), 'utf8')
)

const cookieName = 'careerhive-session'

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  path: '/api',
  secure: process.env.NODE_ENV === 'production',
}

const resetLifetime = 15 * 60_000
const resendCooldown = 60_000

function passwordCredentials(password) {
  const salt = randomBytes(16)

  return {
    passwordSalt: salt.toString('hex'),
    passwordHash: scryptSync(password, salt, 32).toString('hex'),
  }
}

function normalizeEmail(email) {
  if (typeof email !== 'string') return null

  const address = email.trim().toLowerCase()

  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)
    ? address
    : null
}

const validPassword = password =>
  typeof password === 'string' && password.length > 0

const resetDigest = token =>
  createHash('sha256').update(token).digest('hex')

function blankProfile(name = '', email = '', id = 'profile-' + randomUUID()) {
  return {
    id,
    revision: 1,
    name,
    email,
    photo: '',
    degree: '',
    major: '',
    school: '',
    graduationDate: '',
    skills: [],
    lookingFor: [],
    locations: [],
    workAuthorization: '',
  }
}

export const guestProfile = blankProfile()

export const auth = express.Router()

export async function configureAuth(app, {
  store,
  secret,
  seedDemo = false,
}) {
  const key = requireJwtSecret(secret)

  await store.initialize()

  if (seedDemo) {
    const fixtures = JSON.parse(
      readFileSync(new URL('./data/accounts.json', import.meta.url), 'utf8')
    )

    for (const fixture of fixtures) {
      const email = normalizeEmail(fixture.email)

      if (!email || !validPassword(fixture.password)) {
        throw new Error('Invalid account fixture.')
      }

      if (await store.findByEmail(email)) continue

      const isDemo = email === normalizeEmail(demo.email)

      try {
        await store.create({
          email,
          name: isDemo ? demo.name : fixture.name ?? '',
          profileId: isDemo ? demo.id : 'profile-' + randomUUID(),
          ...passwordCredentials(fixture.password),
        })
      } catch (error) {
        if (error.code !== 11000) throw error
      }
    }
  }

  app.locals.accountAuth = {
    store,
    secret: key,
    profiles: new Map(),
    resets: new Map(),
  }
}

function isDemoAccount(account) {
  return account.email === normalizeEmail(demo.email) && account.profileId === demo.id
}

export function getStarterDemoProfile(account) {
  return isDemoAccount(account) && account.profile.revision === demo.revision
    ? structuredClone(demo)
    : null
}

async function accountView(state, record) {
  const id = String(record._id)

  if (!state.profiles.has(id)) {
    const stored = await loadStoredProfile(record.email)
    state.profiles.set(id, {
      id,
      _id: id,
      email: record.email,
      name: record.name,
      profileId: record.profileId,
      profile: stored ?? (isDemoAccount(record)
        ? structuredClone(demo)
        : blankProfile(record.name, record.email, record.profileId)),
    })
  }

  return state.profiles.get(id)
}

const sessionToken = req =>
  /(?:^|;\s*)careerhive-session=([^;]*)/
    .exec(req.headers.cookie ?? '')?.[1]

auth.use(async (req, res, next) => {
  const state = req.app.locals.accountAuth

  if (!state) {
    return res.status(503).json({
      error: 'Account authentication is unavailable right now.',
    })
  }

  const claims = verifySession(sessionToken(req), state.secret)

  if (claims) {
    const account = await state.store.findBySession(
      claims.accountId,
      claims.jti
    )

    if (account) {
      req.authSession = claims
      req.account = await accountView(state, account)
    }
  }

  next()
})

const resetPaths = ['/forgot-password', '/reset-password']

auth.all(['/signup', '/login', '/logout', ...resetPaths], (req, res, next) => {
  res.set('Cache-Control', 'no-store')

  if (req.method !== 'POST') {
    return res.set('Allow', 'POST').status(405).json({
      error: 'Method not allowed',
    })
  }

  next()
})

async function startSession(req, res, account, status) {
  const state = req.app.locals.accountAuth

  const { token, session } = signSession(
    account._id,
    state.secret
  )

  const added = await state.store.addSession(account, session)

  if (!added) {
    return res.status(401).json({
      error: 'Please sign in again.',
    })
  }

  if (req.authSession) {
    await state.store.removeSession(
      req.authSession.accountId,
      req.authSession.jti
    )
  }

  const profile = (await accountView(state, account)).profile

  return res.cookie(cookieName, token, {
    ...cookieOptions,
    maxAge: SESSION_LIFETIME_SECONDS * 1000,
  }).status(status).json({
    ok: true,
    profile,
  })
}

auth.post(['/signup', '/login'], express.json(), async (req, res) => {
  const { name, email, password } = req.body ?? {}
  const address = normalizeEmail(email)
  const { store } = req.app.locals.accountAuth

  if (!address || !validPassword(password)
    || (req.path === '/signup' &&
      (typeof name !== 'string' || !name.trim()))) {
    return res.status(400).json({
      error: 'Enter a valid name, email and password.',
    })
  }

  const existing = await store.findByEmail(address)

  if (req.path === '/login') {
    const correctPassword = existing && timingSafeEqual(
      Buffer.from(existing.passwordHash, 'hex'),
      scryptSync(
        password,
        Buffer.from(existing.passwordSalt, 'hex'),
        32
      )
    )

    if (!correctPassword) {
      return res.status(401).json({
        error: 'Incorrect email or password. Please try again.',
      })
    }

    return startSession(req, res, existing, 200)
  }

  if (existing) {
    return res.status(409).json({
      error: 'Email in use. Please sign in.',
    })
  }

  let account

  try {
    account = await store.create({
      email: address,
      name: name.trim(),
      profileId: 'profile-' + randomUUID(),
      ...passwordCredentials(password),
    })
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        error: 'Email in use. Please sign in.',
      })
    }

    throw error
  }

  return startSession(req, res, account, 201)
})

auth.post(resetPaths, (req, res, next) => {
  if (!req.app.locals.passwordReset) {
    return res.status(503).json({
      error: 'Password recovery is unavailable right now.',
    })
  }

  next()
}, express.json())

auth.post('/forgot-password', async (req, res) => {
  const address = normalizeEmail(req.body?.email)

  if (!address) {
    return res.status(400).json({
      error: 'Enter a valid email address.',
    })
  }

  const state = req.app.locals.accountAuth
  const delivery = req.app.locals.passwordReset

  // The local demo sets onlyEmail to limit recovery to one test account.
  const account = !delivery.onlyEmail || address === delivery.onlyEmail
    ? await state.store.findByEmail(address)
    : null

  if (account) {
    const id = String(account._id)
    const now = Date.now()
    const pending = state.resets.get(id)

    if (!pending || now - pending.issuedAt >= resendCooldown) {
      const token = randomBytes(32).toString('base64url')

      const link = new URL('/#/reset-password?token=' + token, delivery.origin).href

      const issued = {
        email: address,
        digest: resetDigest(token),
        expiresAt: now + resetLifetime,
        issuedAt: now,
      }

      state.resets.set(id, issued)

      // Reply without waiting, so response time does not reveal whether the account exists.
      Promise.resolve(delivery.deliver(link, address)).catch(error => {
        console.error('Password reset email failed:', error.message)
        if (state.resets.get(id) === issued) state.resets.delete(id)
      })
    }
  }

  return res.status(202).json({ ok: true })
})

auth.post('/reset-password', async (req, res) => {
  const { token, password, confirmPassword } = req.body ?? {}
  const state = req.app.locals.accountAuth

  const digest = typeof token === 'string' ? resetDigest(token) : null
  const [id, reset] = [...state.resets].find(([, issued]) => issued.digest === digest) ?? []

  if (!reset || Date.now() >= reset.expiresAt) {
    return res.status(400).json({
      error: 'This reset link is invalid or has expired.',
    })
  }

  if (!validPassword(password) || password !== confirmPassword) {
    return res.status(400).json({
      error: 'Enter matching passwords.',
    })
  }

  // Consume the link before awaiting the database update.
  state.resets.delete(id)

  const account = await state.store.findByEmail(reset.email)

  const changed = account && await state.store.replacePassword(
    account,
    passwordCredentials(password)
  )

  if (!changed) {
    return res.status(400).json({
      error: 'This reset link is invalid or has expired.',
    })
  }

  return res.json({ ok: true })
})

auth.post('/logout', async (req, res) => {
  const { store } = req.app.locals.accountAuth

  if (req.authSession) {
    await store.removeSession(
      req.authSession.accountId,
      req.authSession.jti
    )
  }

  return res.clearCookie(cookieName, cookieOptions).json({
    ok: true,
    profile: guestProfile,
  })
})

auth.use((error, req, res, next) => {
  if (res.headersSent) return next(error)

  if (error.type === 'entity.parse.failed'
    || error.type === 'entity.too.large') {
    return res.status(error.status).json({
      error: 'Invalid account request.',
    })
  }

  return res.status(503).json({
    error: 'Account service is unavailable. Please try again.',
  })
})
