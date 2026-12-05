import { readFileSync } from 'node:fs'
import Discussion from './models/Discussion.js'
import Job from './models/Job.js'
import { seedMissingRecords } from './seed.js'

export async function seedDiscussionCatalog() {
  const fixtures = JSON.parse(
    readFileSync(
      new URL('./data/discussions.json', import.meta.url),
      'utf8'
    )
  )

  const records = fixtures.map(post => ({
    id: post.id,
    jobId: post.jobId,
    topic: post.topic,
    body: post.body,
    anonymous: post.anonymous,
    author: post.anonymous ? 'Anonymous' : post.author,
    createdAt: new Date(post.createdAt),
    seeded: true,
  }))

  if (new Set(records.map(post => post.id)).size !== records.length) {
    throw new Error('Duplicate discussion fixture ID.')
  }

  for (const record of records) {
    await new Discussion(record).validate()

    if (!(await Job.exists({ id: record.jobId }))) {
      throw new Error('Discussion fixture references an unknown job.')
    }
  }

  await Discussion.createIndexes()

  return seedMissingRecords(
    Discussion.collection,
    records
  )
}
