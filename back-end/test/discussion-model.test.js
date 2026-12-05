import assert from 'node:assert/strict'
import Discussion, {
  publicDiscussion,
} from '../models/Discussion.js'

const valid = {
  id: 'post-test',
  jobId: 'brightspace-software-intern',
  authorAccountId: '507f1f77bcf86cd799439011',
  author: 'Test Student',
  topic: 'Interview',
  body: 'A test discussion.',
  anonymous: false,
}

describe('Discussion model', () => {
  it('accepts a valid authenticated discussion', async () => {
    const post = new Discussion(valid)

    await post.validate()

    assert.ok(post.createdAt instanceof Date)
    assert.equal(post.seeded, false)
  })

  it('requires an authenticated author for new posts', async () => {
    const post = new Discussion({
      ...valid,
      authorAccountId: undefined,
    })

    await assert.rejects(
      post.validate(),
      error => Boolean(error.errors?.authorAccountId)
    )
  })

  it('allows existing sample posts without an account', async () => {
    const post = new Discussion({
      ...valid,
      authorAccountId: undefined,
      seeded: true,
    })

    await post.validate()
  })

  it('rejects unsupported topics', async () => {
    const post = new Discussion({
      ...valid,
      topic: 'Invalid topic',
    })

    await assert.rejects(
      post.validate(),
      error => Boolean(error.errors?.topic)
    )
  })

  it('rejects an empty discussion body', async () => {
    const post = new Discussion({
      ...valid,
      body: '   ',
    })

    await assert.rejects(
      post.validate(),
      error => Boolean(error.errors?.body)
    )
  })

  it('redacts private author identity from anonymous posts', () => {
    const post = new Discussion({
      ...valid,
      anonymous: true,
      requestId: 'private-request',
    })

    const result = publicDiscussion(post)

    assert.equal(result.author, 'Anonymous')
    assert.equal(result.authorAccountId, undefined)
    assert.equal(result.requestId, undefined)
    assert.equal(result.seeded, undefined)
    assert.equal(result._id, undefined)
    assert.deepEqual(post.toJSON(), result)
  })

  it('preserves the public author name for named posts', () => {
    const result = publicDiscussion(new Discussion(valid))

    assert.equal(result.author, 'Test Student')
    assert.equal(result.authorAccountId, undefined)
  })
})
