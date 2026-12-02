import assert from 'node:assert/strict'

import { randomUUID } from 'node:crypto'

import { connectDatabase, disconnectDatabase } from '../db.js'

const id = randomUUID()

let collection

let inserted = false

let phase = 'MongoDB connection'

async function expectUnauthorized(operation) {
  try {
    await operation()
  } catch (error) {
    console.log('Access check error code:', error.code ?? 'unknown')

    const denied =
      error.code === 13 ||
      error.codeName === 'Unauthorized' ||
      (
        error.code === 8000 &&
        /not authorized|unauthorized|not allowed to do action/i.test(
          error.message ?? ''
        )
      )

    if (denied) return

    throw new Error('Unexpected database error during isolation check.')
  }

  console.error('FAIL: Operation was unexpectedly allowed.')
  throw new Error('Database isolation is not enforced.')
}

try {

  const connection = await connectDatabase({ test: true })

  console.log('PASS: MongoDB connection established')

  console.log('Database:', connection.name)

  assert.equal(connection.name, process.env.MONGODB_TEST_DB_NAME)

  phase = 'Test database write'

  collection = connection.db.collection('_connection_checks')

  await collection.insertOne({

    _id: id,
    message: 'CareerHive MongoDB connection test',
    createdAt: new Date(),

  })

  inserted = true

  console.log('PASS: Test record inserted')

  phase = 'Test database read'

  const record = await collection.findOne({ _id: id })

  assert.equal(
    record?.message,
    'CareerHive MongoDB connection test'
  )

  console.log('PASS: Test record retrieved')

  const sharedCollection = connection.getClient()

    .db('careerhive_dev')
    .collection('_connection_checks')

  phase = 'Shared database read isolation'

  await expectUnauthorized(() =>
    sharedCollection.findOne({ _id: id })
  )

  console.log('PASS: Test user cannot read shared development data')

  phase = 'Shared database write isolation'

  await expectUnauthorized(() =>
    sharedCollection.updateOne(
      { _id: { $in: [] } },
      { $set: { message: 'Isolation check' } },
      { upsert: false }
    )
  )

  console.log('PASS: Test user cannot write shared development data')

} catch {
  console.error(`FAIL: ${phase}`)
  process.exitCode = 1

} finally {
  try {
    if (inserted) {
      const result = await collection.deleteOne({ _id: id })

      assert.equal(result.deletedCount, 1)

      console.log('PASS: Test record cleaned up')

    }

  } catch {
    console.error('FAIL: Test record cleanup failed')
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
