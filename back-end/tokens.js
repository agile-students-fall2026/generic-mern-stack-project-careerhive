import jwt from 'jsonwebtoken'
import { randomUUID } from 'node:crypto'

export const SESSION_LIFETIME_SECONDS = 8 * 60 * 60

const issuer = 'careerhive'
const audience = 'careerhive-web'

export function requireJwtSecret(secret) {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('A valid JWT_SECRET is required.')
  }

  return secret
}

export function signSession(accountId, secret) {
  const key = requireJwtSecret(secret)
  const jti = randomUUID()
  const now = Math.floor(Date.now() / 1000)

  const token = jwt.sign({ iat: now }, key, {
    algorithm: 'HS256',
    subject: String(accountId),
    jwtid: jti,
    issuer,
    audience,
    expiresIn: SESSION_LIFETIME_SECONDS,
  })

  return {
    token,
    session: {
      jti,
      expiresAt: new Date(
        (now + SESSION_LIFETIME_SECONDS) * 1000
      ),
    },
  }
}

export function verifySession(token, secret) {
  const key = requireJwtSecret(secret)

  if (typeof token !== 'string' || !token) {
    return null
  }

  try {
    const claims = jwt.verify(token, key, {
      algorithms: ['HS256'],
      issuer,
      audience,
    })

    if (
      typeof claims.sub !== 'string' ||
      !/^[a-f0-9]{24}$/i.test(claims.sub) ||
      typeof claims.jti !== 'string' ||
      !claims.jti ||
      !Number.isInteger(claims.exp)
    ) {
      return null
    }

    return {
      accountId: claims.sub,
      jti: claims.jti,
    }
  } catch {
    return null
  }
}
