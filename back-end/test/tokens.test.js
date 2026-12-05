import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import jwt from 'jsonwebtoken'
import {
  signSession,
  verifySession,
  SESSION_LIFETIME_SECONDS,
} from '../tokens.js'

const secret = randomBytes(32).toString('hex')
const accountId = '507f1f77bcf86cd799439011'

describe('JWT session tokens', () => {
  it('signs and verifies the account identity', () => {
    const { token, session } = signSession(accountId, secret)

    assert.deepEqual(verifySession(token, secret), {
      accountId,
      jti: session.jti,
    })

    const claims = jwt.decode(token)

    assert.equal(
      claims.exp - claims.iat,
      SESSION_LIFETIME_SECONDS
    )

    assert.equal(
      claims.exp * 1000,
      session.expiresAt.getTime()
    )
  })

  it('rejects a token signed with a different secret', () => {
    const { token } = signSession(accountId, secret)

    assert.equal(
      verifySession(token, randomBytes(32).toString('hex')),
      null
    )
  })

  it('rejects an expired token', () => {
    const token = jwt.sign({}, secret, {
      algorithm: 'HS256',
      subject: accountId,
      jwtid: 'expired-session',
      issuer: 'careerhive',
      audience: 'careerhive-web',
      expiresIn: -1,
    })

    assert.equal(verifySession(token, secret), null)
  })

  it('rejects a malformed or missing token', () => {
    assert.equal(verifySession('invalid-token', secret), null)
    assert.equal(verifySession(undefined, secret), null)
  })

  it('rejects tokens without an expiration', () => {
    const token = jwt.sign({}, secret, {
      algorithm: 'HS256',
      subject: accountId,
      jwtid: 'missing-expiration',
      issuer: 'careerhive',
      audience: 'careerhive-web',
    })

    assert.equal(verifySession(token, secret), null)
  })

  it('rejects an insecure signing secret', () => {
    assert.throws(() => signSession(accountId, 'short'))
  })
})
