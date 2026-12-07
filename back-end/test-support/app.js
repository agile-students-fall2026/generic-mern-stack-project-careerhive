import { randomBytes } from 'node:crypto'
import app from '../app.js'
import { configureAuth } from '../auth.js'
import { createMemoryDiscussionStore } from './discussions.js'

const records = new Map()

const copy = record =>
  record ? structuredClone(record) : null

const byId = id =>
  [...records.values()].find(record =>
    record._id === String(id)
  )

const memoryAccounts = {
  async initialize() {},

  async findByEmail(email) {
    return copy(records.get(email))
  },

  async create(input) {
    if (records.has(input.email)) {
      const error = new Error('Duplicate email.')
      error.code = 11000
      throw error
    }

    const record = {
      ...input,
      _id: randomBytes(12).toString('hex'),
      activeSessions: [],
    }

    records.set(record.email, record)

    return copy(record)
  },

  async addSession(account, session) {
    const record = byId(account._id)

    if (!record || record.passwordHash !== account.passwordHash) {
      return false
    }

    record.activeSessions = record.activeSessions.filter(
      item => item.expiresAt.getTime() > Date.now()
    )

    record.activeSessions.push(structuredClone(session))

    return true
  },

  async findBySession(accountId, jti) {
    const record = byId(accountId)

    if (!record?.activeSessions.some(session =>
      session.jti === jti &&
      session.expiresAt.getTime() > Date.now()
    )) {
      return null
    }

    const result = copy(record)

    delete result.passwordHash
    delete result.passwordSalt
    delete result.activeSessions

    return result
  },

  async removeSession(accountId, jti) {
    const record = byId(accountId)

    if (record) {
      record.activeSessions = record.activeSessions.filter(
        session => session.jti !== jti
      )
    }
  },

  async replacePassword(account, credentials) {
    const record = byId(account._id)

    if (!record || record.passwordHash !== account.passwordHash) {
      return false
    }

    Object.assign(record, credentials)
    record.activeSessions = []

    return true
  },
}

await configureAuth(app, {
  store: memoryAccounts,
  secret: randomBytes(32).toString('hex'),
  seedDemo: true,
})


app.locals.discussionStore = createMemoryDiscussionStore()
app.locals.matchDemo = true

export default app
