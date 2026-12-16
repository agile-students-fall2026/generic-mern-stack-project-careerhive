import { expect } from 'chai'
import { connectDatabase, disconnectDatabase } from '../db.js'
import { previewGreenhouseJobs, upsertGreenhouseJobs } from '../greenhouse-import.js'
import Job from '../models/Job.js'

const analyst = {
  id: 8194291, internal_job_id: 101, title: 'Data Analyst Intern',
  location: { name: 'New York, Seattle' }, absolute_url: 'https://stripe.com/jobs/search?gh_jid=8194291',
  first_published: '2026-10-01T11:05:29-04:00', application_deadline: '2027-01-20T23:59:00-05:00',
  content: '&lt;p&gt;Build reports with a small team.&lt;/p&gt;&lt;p&gt;You must be authorized to work in the US without visa sponsorship. However, exceptions apply to certain teams.&lt;/p&gt;&lt;p&gt;The role also requires writing documentation.&lt;/p&gt;',
  pay_input_ranges: [{ min_cents: 5000000, max_cents: 7500000, currency_type: 'USD', title: 'NYC salary range' }],
}
const engineer = {
  ...analyst, id: 8128745, title: 'Software Engineer Intern', application_deadline: null,
  content: '<p>This role requires access to technology controlled by export laws without sponsorship for an export license.</p>',
}
const board = (jobs, total = jobs.length) => async url => {
  const request = new URL(url)
  if (request.searchParams.has('pay_transparency')) {
    const post = jobs.find(job => String(job.id) === request.pathname.split('/').at(-1))
    return post ? Response.json(post) : new Response(null, { status: 404 })
  }
  return Response.json({ jobs, meta: { total } })
}
const analystId = 'greenhouse:stripe:8194291'
const engineerId = 'greenhouse:stripe:8128745'

describe('Greenhouse pilot import', () => {
  it('normalizes approved posts and preserves distinct IDs, links, and unknown fields', async () => {
    const { jobs, missing } = await previewGreenhouseJobs(board([analyst, engineer, { id: 10 }]))
    expect(jobs.map(job => job.id)).to.have.members([analystId, engineerId])
    expect(missing).to.deep.equal(['8332681'])
    const saved = jobs.find(job => job.id === analystId)
    expect(saved).to.include({
      location: 'New York, Seattle', applicationUrl: analyst.absolute_url,
      postedAt: '2026-10-01', deadline: '2027-01-20', pay: 'USD 50,000–75,000 (NYC salary range)',
      workAuthorization: 'You must be authorized to work in the US without visa sponsorship. However, exceptions apply to certain teams.',
    })
    expect(saved.description).to.deep.equal([
      'Build reports with a small team.',
      'You must be authorized to work in the US without visa sponsorship. However, exceptions apply to certain teams.',
      'The role also requires writing documentation.',
    ])
    expect(saved.match.skillWeights).to.have.property('SQL')
    expect(saved).not.to.have.any.keys('content', 'sponsorsVisa')
    const other = jobs.find(job => job.id === engineerId)
    expect(other).not.to.have.any.keys('deadline', 'workAuthorization', 'sponsorsVisa')
  })

  it('rejects unavailable, incomplete, or unsafe feeds before producing jobs', async () => {
    const cases = [
      [async () => new Response(null, { status: 429 }), /HTTP 429/],
      [board([analyst], 2), /incomplete/],
      [board([analyst, analyst]), /duplicate/],
      [board([{ ...analyst, absolute_url: 'https://example.test/other' }]), /employer link/],
    ]
    for (const [fetchFeed, message] of cases) {
      const error = await previewGreenhouseJobs(fetchFeed).then(
        () => expect.fail('Expected rejected board'),
        error => error,
      )
      expect(error.message).to.match(message)
    }
  })

  it('refreshes stable records and keeps posts missing from a later feed', async () => {
    await connectDatabase({ test: true })
    const filter = { id: { $in: [analystId, engineerId] } }
    try {
      await Job.deleteMany(filter)
      const first = await previewGreenhouseJobs(board([analyst, engineer]))
      expect(await upsertGreenhouseJobs(first.jobs)).to.deep.equal({ inserted: 2, refreshed: 0 })
      const original = await Job.findOne({ id: analystId }).lean()
      const second = await previewGreenhouseJobs(board([{
        ...analyst, title: 'Updated Analyst Intern', application_deadline: null, content: '<p>Write reports.</p>',
      }]))
      expect(await upsertGreenhouseJobs(second.jobs)).to.deep.equal({ inserted: 0, refreshed: 1 })
      const refreshed = await Job.findOne({ id: analystId }).lean()
      expect(refreshed._id).to.deep.equal(original._id)
      expect(refreshed.title).to.equal('Updated Analyst Intern')
      expect(refreshed).not.to.have.any.keys('deadline', 'workAuthorization')
      expect(refreshed.source).to.include({ provider: 'greenhouse', postId: analyst.id })
      expect(await Job.countDocuments(filter)).to.equal(2)
    } finally {
      await Job.deleteMany(filter)
      await disconnectDatabase()
    }
  })
})
