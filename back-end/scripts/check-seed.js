import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { connectDatabase, disconnectDatabase } from '../db.js'
import { seedMissingRecords } from '../seed.js'

const runId = randomUUID()

let collection

try {
  const connection = await connectDatabase({ test: true })

  collection = connection.db.collection('_seed_checks')

  await collection.createIndex(
    { runId: 1, id: 1 },
    { unique: true }
  )

  const jobs = JSON.parse(
    readFileSync(new URL('../data/jobs.json', import.meta.url), 'utf8')
  )

  assert.ok(jobs.length > 0)

  const sample = { ...jobs[0], runId }
  const keys = ['runId', 'id']
  const filter = { runId, id: sample.id }

  const first = await seedMissingRecords(
    collection, [sample], keys
  )

  assert.equal(first.inserted, 1)
  console.log('PASS: First seed inserted a record')

  await collection.updateOne(
    filter,
    { $set: { title: 'User edited title' } }
  )

  const second = await seedMissingRecords(
    collection, [sample], keys
  )

  assert.equal(second.inserted, 0)
  assert.equal(second.existing, 1)

  const saved = await collection.findOne(filter)

  assert.equal(saved.title, 'User edited title')
  assert.equal(await collection.countDocuments(filter), 1)

  console.log('PASS: Repeated seed did not create duplicates')
  console.log('PASS: Seed preserved user changes')

} catch {
  console.error('FAIL: Seed verification failed')
  process.exitCode = 1

} finally {
  try {
    if (collection) {
      await collection.deleteMany({ runId })
      console.log('PASS: Seed test records cleaned up')
    }
  } catch {
    console.error('FAIL: Seed test cleanup failed')
    process.exitCode = 1
  }

  try {
    await disconnectDatabase()
    console.log('PASS: MongoDB connection closed')
  } catch {
    console.error('FAIL: Connection shutdown failed')
    process.exitCode = 1
  }
}
