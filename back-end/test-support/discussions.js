import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { discussionRequestHash, publicDiscussion } from '../models/Discussion.js'

export function createMemoryDiscussionStore() {
  const records = JSON.parse(
    readFileSync(
      new URL('../data/discussions.json', import.meta.url),
      'utf8'
    )
  )

  return {
    async list({ jobId, topic, viewerId } = {}) {
      return records
        .filter(post =>
          !post.deletedAt &&
          (jobId === undefined || post.jobId === jobId) &&
          (topic === undefined || post.topic === topic)
        )
        .sort((a, b) =>
          Date.parse(b.createdAt) - Date.parse(a.createdAt)
        )
        .map(post => publicDiscussion(post, viewerId))
    },

    async create(input) {
      const existing = input.requestId
        ? records.find(post =>
            post.authorAccountId === input.authorAccountId &&
            post.requestId === input.requestId
          )
        : null

      if (existing) {
        if (existing.requestHash !== discussionRequestHash(input)) {
          const error = new Error('Duplicate request conflict.')

          error.code = 'DISCUSSION_REQUEST_CONFLICT'

          throw error
        }

        if (existing.deletedAt) {
          const deleted = new Error('This post was deleted.')

          deleted.code = 'DISCUSSION_DELETED'

          throw deleted
        }

        return publicDiscussion(existing, input.authorAccountId)
      }

      const record = {
        ...input,
        requestHash: discussionRequestHash(input),
        id: 'post-' + randomUUID(),
        createdAt: new Date().toISOString(),
        author: input.anonymous ? 'Anonymous' : input.author,
      }

      records.unshift(record)

      return publicDiscussion(record, input.authorAccountId)
    },

    async findAuthor({ id, jobId }) {
      const post = records.find(post => post.id === id && post.jobId === jobId && !post.deletedAt)

      return post && { accountId: String(post.authorAccountId ?? '') }
    },

    async update({ id, authorAccountId, topic, body }) {
      const post = records.find(post =>
        post.id === id && post.authorAccountId === authorAccountId && !post.deletedAt
      )

      if (!post) return null

      post.requestHash ??= discussionRequestHash(post)

      return publicDiscussion(Object.assign(post, { topic, body }), authorAccountId)
    },

    async remove({ id, authorAccountId }) {
      const post = records.find(post =>
        post.id === id && post.authorAccountId === authorAccountId && !post.deletedAt
      )

      if (post) {
        post.deletedAt = new Date()
        delete post.body
        delete post.author
      }
    },
  }
}
