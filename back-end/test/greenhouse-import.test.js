import { expect } from 'chai'
import { connectDatabase, disconnectDatabase } from '../db.js'
import { descriptionMetadata, descriptionParagraphs } from '../greenhouse-description.js'
import { previewGreenhouseJobs, reviewedGreenhouseSnapshot, upsertGreenhouseJobs } from '../greenhouse-import.js'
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
const board = (jobs, { total = jobs.length, page = '', token = 'stripe' } = {}) => async url => {
  const request = new URL(url)
  if (request.hostname === 'stripe.com') return new Response(page, { status: page ? 200 : 503 })
  if (request.searchParams.has('pay_transparency')) {
    const post = jobs.find(job => String(job.id) === request.pathname.split('/').at(-1))
    return post ? Response.json(post) : new Response(null, { status: 404 })
  }
  return Response.json(request.pathname.includes(`/boards/${token}/`) ? { jobs, meta: { total } } : { jobs: [], meta: { total: 0 } })
}
const analystId = 'greenhouse:stripe:8194291'
const engineerId = 'greenhouse:stripe:8128745'

describe('Greenhouse pilot import', () => {
  it('normalizes approved posts and preserves distinct IDs, links, and unknown fields', async () => {
    const { jobs, missing } = await previewGreenhouseJobs(board([analyst, engineer, { id: 10 }]))
    expect(jobs.map(job => job.id)).to.have.members([analystId, engineerId])
    expect(missing).to.include('8332681').and.not.include('8194291')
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

  it('uses the reviewed location, arrangement, and job type for other employers', async () => {
    const post = id => ({ ...analyst, id, location: { name: 'Hybrid - New York, NY' } })
    const coinbase = await previewGreenhouseJobs(board([
      {
        ...post(8175471), absolute_url: 'https://www.coinbase.com/careers/positions/8175471',
        pay_input_ranges: [{ title: 'Hourly Rate', currency_type: 'USD', min_cents: 5000, max_cents: 5000 }],
      },
    ], { token: 'coinbase' }))
    expect(coinbase.jobs).to.have.length(1)
    expect(coinbase.jobs[0]).to.include({
      id: 'greenhouse:coinbase:8175471', company: 'Coinbase', location: 'New York, NY', workArrangement: 'hybrid', jobType: 'internship', pay: 'USD 50 per hour',
    })
    const scale = await previewGreenhouseJobs(board([
      { ...post(4730836005), absolute_url: 'https://job-boards.greenhouse.io/scaleai/jobs/4730836005' },
    ], { token: 'scaleai' }))
    expect(scale.jobs[0]).to.include({ location: 'Hybrid - New York, NY', jobType: 'entry-level', workArrangement: 'unknown' })
  })

  it('rejects unavailable, incomplete, or unsafe feeds before producing jobs', async () => {
    const cases = [
      [async () => new Response(null, { status: 429 }), /HTTP 429/],
      [board([analyst], { total: 2 }), /incomplete/],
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

  it('keeps work authorization qualifications across paragraphs and omits unclear wording', () => {
    const excerpt = content => descriptionMetadata(descriptionParagraphs(content)).workAuthorization
    const full = 'We offer visa sponsorship. However, interns are excluded.'
    for (const content of [
      '<p>We offer visa sponsorship.</p><p>However, interns are excluded.</p>',
      '<p>We offer visa sponsorship.<br>However, interns are excluded.</p>',
      '<ul><li>We offer visa sponsorship.</li><li>However, interns are excluded.</li></ul>',
    ]) expect(excerpt(content), content).to.equal(full)
    expect(excerpt('<p>We offer visa sponsorship.</p><p>Join a small team.</p><p>We cannot sponsor visas for interns.</p>'))
      .to.equal('We offer visa sponsorship. We cannot sponsor visas for interns.')
    for (const limit of ['No sponsorship for interns.', 'Sponsorship is limited to full-time employees.']) {
      expect(excerpt(`<p>We offer visa sponsorship. ${limit}</p>`)).to.equal(`We offer visa sponsorship. ${limit}`)
      expect(excerpt(`<p>We offer visa sponsorship.</p><p>${limit}</p>`)).to.equal(`We offer visa sponsorship. ${limit}`)
      expect(excerpt(`<p>We offer visa sponsorship.</p><p>Join a small team.</p><p>${limit}</p>`)).to.equal(undefined)
    }
    expect(excerpt('<p>Lead projects that need executive sponsorship.</p><p>We offer visa sponsorship.</p>')).to.equal('We offer visa sponsorship.')
    expect(excerpt('<p>We offer visa sponsorship.</p><p>Join a small team.</p>')).to.equal('We offer visa sponsorship.')
    for (const content of [
      '<p>We offer visa sponsorship.</p><p>Interns are excluded.</p>',
      '<p>We offer visa sponsorship.</p><p>Limited to full-time employees.</p>',
      '<p>We offer visa sponsorship.</p><p>No interns.</p>',
      '<p>We offer visa sponsorship.</p><p>Join a small team.</p><p>Sponsorship is not available for interns.</p>',
      '<p>We offer visa sponsorship.</p><p>Join a small team.</p><p>Sponsorship varies by role.</p>',
      '<p>We offer visa sponsorship.</p><h3>Exceptions</h3><p>Internships.</p>',
      `<p>We offer visa sponsorship.</p><p>However, ${'some teams differ and '.repeat(20)}interns are excluded.</p>`,
    ]) expect(excerpt(content), content).to.equal(undefined)
  })

  it('uses the board description when the detail text is empty and skips posts with neither', async () => {
    const empty = '<p>&nbsp;</p>'
    const feed = (content, detailContent) => async url => {
      const post = { ...analyst, content: new URL(url).searchParams.has('pay_transparency') ? detailContent : content }
      return board([post])(url)
    }
    const fallback = await previewGreenhouseJobs(feed('<p>Write reports.</p>', empty))
    expect(fallback.jobs[0].description).to.deep.equal(['Write reports.'])
    const skipped = await previewGreenhouseJobs(feed(empty, '&lt;p&gt;&amp;nbsp;&lt;/p&gt;'))
    expect(skipped.jobs).to.deep.equal([])
    expect(skipped.empty).to.deep.equal(['8194291'])
    expect(skipped.missing).not.to.include('8194291')
  })

  it('shows reviewed pay only while the employer page still has the reviewed wording', async () => {
    const post = { ...analyst, pay_input_ranges: [] }
    const wording = range => `<main><p>The annual US base salary range for this role is <b>${range}</b>.</p></main>`
    const preview = page => previewGreenhouseJobs(board([post], { page }))
    const current = await preview(wording('$130,000 - $169,000'))
    expect(current.jobs[0].pay).to.equal('USD 130,000–169,000 annual U.S. base salary')
    expect(current.unconfirmedPay).to.deep.equal([])
    for (const page of [wording('$140,000 - $180,000'), '<main><p>Pay varies by location.</p></main>', '']) {
      const changed = await preview(page)
      expect(changed.jobs[0]).not.to.have.property('pay')
      expect(changed.unconfirmedPay).to.deep.equal(['8194291'])
    }
  })

  it('accepts exported reviewed jobs and rejects invalid snapshots', async () => {
    const { jobs } = await previewGreenhouseJobs(board([analyst, engineer]))
    const exported = JSON.parse(JSON.stringify(jobs))
    expect(reviewedGreenhouseSnapshot(exported)).to.deep.equal(exported)
    const [reviewed] = exported
    expect(() => reviewedGreenhouseSnapshot({})).to.throw('Expected an array')
    for (const input of [
      [...exported, reviewed],
      [{ ...reviewed, source: { ...reviewed.source, lastCheckedAt: 'yesterday' } }],
      [{ ...reviewed, id: 'greenhouse:stripe:1', source: { ...reviewed.source, postId: 1 } }],
    ]) {
      expect(() => reviewedGreenhouseSnapshot(input)).to.throw(/invalid, unreviewed or duplicate/)
    }
  })

  it('refreshes stable records and keeps posts missing from a later feed', async () => {
    await connectDatabase({ test: true })
    const filter = { id: { $in: [analystId, engineerId] } }
    try {
      await Job.deleteMany(filter)
      const first = await previewGreenhouseJobs(board([analyst, engineer]))
      const snapshot = reviewedGreenhouseSnapshot(JSON.parse(JSON.stringify(first.jobs)))
      expect(await upsertGreenhouseJobs(snapshot)).to.deep.equal({ inserted: 2, refreshed: 0 })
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
      const emptied = await previewGreenhouseJobs(board([{ ...analyst, title: 'Emptied', content: '<p>&nbsp;</p>' }]))
      await upsertGreenhouseJobs(emptied.jobs)
      expect(await Job.findOne({ id: analystId }).lean()).to.deep.equal(refreshed)
      expect(await Job.countDocuments(filter)).to.equal(2)
    } finally {
      await Job.deleteMany(filter)
      await disconnectDatabase()
    }
  })
})
