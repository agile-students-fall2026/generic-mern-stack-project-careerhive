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

  async list({ jobId, topic, viewerId } = {}) {
    requireConnection()

    const filter = {}

    if (jobId !== undefined) {
      filter.jobId = jobId
    }

    if (topic !== undefined) {
      filter.topic = topic
    }

    const records = await Discussion.find(filter)
      .select('+authorAccountId')
      .sort({ createdAt: -1, _id: -1 })
      .lean()
      .exec()

    return records.map(record => publicDiscussion(record, viewerId))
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

      return publicDiscussion(record, input.authorAccountId)

    } catch (error) {
      if (error.code !== 11000 || !input.requestId) {
        throw error
      }

      const existing = await Discussion.findOne({
        authorAccountId: input.authorAccountId,
        requestId: input.requestId,
      }).select('+authorAccountId').lean().exec()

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

      return publicDiscussion(existing, input.authorAccountId)
    }
  },

  async findAuthor({ id, jobId }) {
    requireConnection()

    const post = await Discussion.findOne({ id, jobId })
      .select('+authorAccountId')
      .lean()
      .exec()

    return post && { accountId: String(post.authorAccountId ?? '') }
  },

  async update({ id, authorAccountId, topic, body }) {
    requireConnection()

    const post = await Discussion.findOneAndUpdate(
      { id, authorAccountId },
      { topic, body },
      { returnDocument: 'after', runValidators: true }
    ).select('+authorAccountId').lean().exec()

    return post && publicDiscussion(post, authorAccountId)
  },

  async remove({ id, authorAccountId }) {
    requireConnection()

    await Discussion.deleteOne({ id, authorAccountId }).exec()
  },
}
