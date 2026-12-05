import mongoose from 'mongoose'
import { randomUUID } from 'node:crypto'
import Discussion, {
  publicDiscussion,
} from './models/Discussion.js'

function requireConnection() {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('Discussion database unavailable.')
  }
}

export const mongoDiscussions = {
  async initialize() {
    requireConnection()
    await Discussion.createIndexes()
  },

  async list({ jobId, topic } = {}) {
    requireConnection()

    const filter = {}

    if (jobId !== undefined) {
      filter.jobId = jobId
    }

    if (topic !== undefined) {
      filter.topic = topic
    }

    const records = await Discussion.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .lean()
      .exec()

    return records.map(publicDiscussion)
  },

  async create(input) {
    requireConnection()

    try {
      const record = await Discussion.create({
        id: 'post-' + randomUUID(),
        jobId: input.jobId,
        authorAccountId: input.authorAccountId,
        author: input.anonymous ? 'Anonymous' : input.author,
        topic: input.topic,
        body: input.body,
        anonymous: input.anonymous,
        requestId: input.requestId,
        createdAt: new Date(),
      })

      return publicDiscussion(record)

    } catch (error) {
      if (error.code !== 11000 || !input.requestId) {
        throw error
      }

      const existing = await Discussion.findOne({
        authorAccountId: input.authorAccountId,
        requestId: input.requestId,
      }).lean().exec()

      if (!existing) throw error

      if (
        existing.jobId !== input.jobId ||
        existing.topic !== input.topic ||
        existing.body !== input.body ||
        existing.anonymous !== input.anonymous
      ) {
        const conflict = new Error(
          'This request ID has already been used.'
        )

        conflict.code = 'DISCUSSION_REQUEST_CONFLICT'

        throw conflict
      }

      return publicDiscussion(existing)
    }
  },
}
