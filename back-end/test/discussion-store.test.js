import { expect } from 'chai'
import mongoose from 'mongoose'
import { connectDatabase, disconnectDatabase } from '../db.js'
import { mongoDiscussions } from '../discussion-store.js'
import Discussion from '../models/Discussion.js'

describe('stored discussions', function () {
  this.timeout(20000)
  const authorAccountId = new mongoose.Types.ObjectId()
  const jobId = 'store-test-job'
  const input = {
    jobId,
    authorAccountId,
    author: 'Store Tester',
    topic: 'Interview',
    body: 'Original text',
    anonymous: false,
    requestId: 'store-retry',
  }

  before(async () => {
    await connectDatabase({ test: true })
    await Discussion.deleteMany({ jobId })
  })

  after(async () => {
    await Discussion.deleteMany({ jobId })
    await disconnectDatabase()
  })

  it('matches a late retry with the original request after an edit and a delete', async () => {
    const created = await mongoDiscussions.create(input)
    const edited = await mongoDiscussions.update({
      id: created.id, authorAccountId, topic: 'Update', body: 'Edited text',
    })

    expect(await mongoDiscussions.create(input)).to.deep.equal(edited)

    try {
      await mongoDiscussions.create({ ...input, body: 'Edited text' })
      expect.fail('a changed retry must conflict')
    } catch (error) {
      expect(error.code).to.equal('DISCUSSION_REQUEST_CONFLICT')
    }

    await mongoDiscussions.remove({ id: created.id, authorAccountId })

    try {
      await mongoDiscussions.create(input)
      expect.fail('a retry after deletion must not recreate the post')
    } catch (error) {
      expect(error.code).to.equal('DISCUSSION_DELETED')
    }

    expect(await mongoDiscussions.list({ jobId })).to.deep.equal([])
    expect(await mongoDiscussions.findAuthor({ id: created.id, jobId })).to.equal(null)
    expect(await Discussion.countDocuments({ jobId })).to.equal(1)

    const marker = await Discussion.findOne({ jobId }).lean()
    expect(marker.body).to.equal(undefined)
    expect(marker.author).to.equal(undefined)
  })

  it('protects older posts without a stored fingerprint through an edit and a delete', async () => {
    const old = { ...input, requestId: 'old-request', body: 'Old post' }
    const created = await mongoDiscussions.create(old)
    await Discussion.updateOne({ id: created.id }, { $unset: { requestHash: 1 } })

    expect((await mongoDiscussions.create(old)).id).to.equal(created.id)

    const edited = await mongoDiscussions.update({
      id: created.id, authorAccountId, topic: 'Update', body: 'Old post, edited',
    })

    expect(await mongoDiscussions.create(old)).to.deep.equal(edited)

    try {
      await mongoDiscussions.create({ ...old, topic: 'Update', body: 'Old post, edited' })
      expect.fail('a retry with the edited text must conflict')
    } catch (error) {
      expect(error.code).to.equal('DISCUSSION_REQUEST_CONFLICT')
    }

    await mongoDiscussions.remove({ id: created.id, authorAccountId })

    try {
      await mongoDiscussions.create(old)
      expect.fail('a retry after deletion must not recreate the post')
    } catch (error) {
      expect(error.code).to.equal('DISCUSSION_DELETED')
    }
  })
})
