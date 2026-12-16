import mongoose from 'mongoose'
import { randomUUID } from 'node:crypto'
import Discussion, {
  discussionRequestHash,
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

    const filter = { deletedAt: null }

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
        requestHash: input.requestId ? discussionRequestHash(input) : undefined,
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
      }).select('+authorAccountId +requestHash +deletedAt').lean().exec()

      if (!existing) throw error

      const sent = existing.requestHash ?? discussionRequestHash(existing)

      if (sent !== discussionRequestHash(input)) {
        const conflict = new Error(
          'This request ID has already been used.'
        )

        conflict.code = 'DISCUSSION_REQUEST_CONFLICT'

        throw conflict
      }

      if (existing.deletedAt) {
        const deleted = new Error('This post was deleted.')

        deleted.code = 'DISCUSSION_DELETED'

        throw deleted
      }

      return publicDiscussion(existing, input.authorAccountId)
    }
  },

  async findAuthor({ id, jobId }) {
    requireConnection()

    const post = await Discussion.findOne({ id, jobId, deletedAt: null })
      .select('+authorAccountId')
      .lean()
      .exec()

    return post && { accountId: String(post.authorAccountId ?? '') }
  },

  async update({ id, authorAccountId, topic, body }) {
    requireConnection()

    const current = await Discussion.findOne({ id, authorAccountId, deletedAt: null })
      .select('+requestHash')
      .lean()
      .exec()

    if (!current) return null

    // Older posts have no stored fingerprint; save it from the original text before the first edit.
    const post = await Discussion.findOneAndUpdate(
      { _id: current._id, deletedAt: null },
      { topic, body, requestHash: current.requestHash ?? discussionRequestHash(current) },
      { returnDocument: 'after', runValidators: true }
    ).select('+authorAccountId').lean().exec()

    return post && publicDiscussion(post, authorAccountId)
  },

  async remove({ id, authorAccountId }) {
    requireConnection()

    const post = await Discussion.findOne({ id, authorAccountId, deletedAt: null })
      .select('+requestHash')
      .lean()
      .exec()

    if (!post) return

    // Keep the request ID and fingerprint so a late retry is refused; drop the text.
    await Discussion.updateOne(
      { _id: post._id, deletedAt: null },
      {
        $set: { deletedAt: new Date(), requestHash: post.requestHash ?? discussionRequestHash(post) },
        $unset: { body: 1, author: 1 },
      }
    ).exec()
  },
}
