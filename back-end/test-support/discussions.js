import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { publicDiscussion } from '../models/Discussion.js'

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
        if (
          existing.jobId !== input.jobId ||
          existing.topic !== input.topic ||
          existing.body !== input.body ||
          existing.anonymous !== input.anonymous
        ) {
          const error = new Error('Duplicate request conflict.')

          error.code = 'DISCUSSION_REQUEST_CONFLICT'

          throw error
        }

        return publicDiscussion(existing, input.authorAccountId)
      }

      const record = {
        ...input,
        id: 'post-' + randomUUID(),
        createdAt: new Date().toISOString(),
        author: input.anonymous ? 'Anonymous' : input.author,
      }

      records.unshift(record)

      return publicDiscussion(record, input.authorAccountId)
    },

    async findAuthor({ id, jobId }) {
      const post = records.find(post => post.id === id && post.jobId === jobId)

      return post && { accountId: String(post.authorAccountId ?? '') }
    },

    async update({ id, authorAccountId, topic, body }) {
      const post = records.find(post =>
        post.id === id && post.authorAccountId === authorAccountId
      )

      return post && publicDiscussion(Object.assign(post, { topic, body }), authorAccountId)
    },

    async remove({ id, authorAccountId }) {
      const index = records.findIndex(post =>
        post.id === id && post.authorAccountId === authorAccountId
      )

      if (index !== -1) records.splice(index, 1)
    },
  }
}
