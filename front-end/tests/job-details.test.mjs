import assert from 'node:assert/strict'
import process from 'node:process'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'

let server
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    server: { middlewareMode: true, hmr: false, watch: null },
    logLevel: 'silent',
  })
})
after(async () => { await server?.close() })

const job = {
  id: 'brightspace-intern', title: 'Software Engineering Intern',
  company: 'Brightspace Labs', location: 'New York, NY', term: 'Summer 2027',
  deadline: '2026-11-13', postedAt: '2026-10-01', pay: '$40–45 / hour',
  sponsorsVisa: true, workAuthorization: 'CPT/OPT accepted; sponsorship available.',
  matchScore: 92, matchSummary: 'Your demo profile matches the listed skills.',
  applicationUrl: 'https://example.com/?job=brightspace-intern',
  description: ['Build tools with a small engineering team.', 'Collaborate with design and product.'],
  requirements: ['Pursuing a degree in Computer Science.', 'Experience with JavaScript.'],
}

async function render(props) {
  const { default: JobDetails } = await server.ssrLoadModule('/src/pages/JobDetails.jsx')
  return renderToStaticMarkup(createElement(JobDetails, props))
}

for (const timeZone of ['America/New_York', 'UTC', 'Asia/Tokyo']) {
  test(`Application Details keeps the calendar deadline in ${timeZone}`, async (context) => {
    const originalTimeZone = process.env.TZ
    process.env.TZ = timeZone
    context.after(() => { if (originalTimeZone === undefined) delete process.env.TZ; else process.env.TZ = originalTimeZone })
    const { default: ApplicationDetails } = await server.ssrLoadModule('/src/pages/ApplicationDetails.jsx')
    const application = { jobId: job.id, stage: 'Saved', note: '', history: [], updatedAt: '2026-11-13T00:30:00Z' }
    const html = renderToStaticMarkup(createElement(ApplicationDetails, { application, job }))
    assert.match(html, /<h3>Deadline<\/h3><p>Nov 13, 2026<\/p>/)
    assert.match(html, new RegExp(`<h3>Last Updated</h3><p>Nov ${timeZone === 'America/New_York' ? 12 : 13}, 2026</p>`))
    const missing = renderToStaticMarkup(createElement(ApplicationDetails, { application, job: { ...job, deadline: null } }))
    assert.match(missing, /<h3>Deadline<\/h3><p>None<\/p>/)
  })
}

test('the selected job exposes its complete metadata and safe company-site link', async () => {
  await assert.doesNotReject(async () => {
    const html = await render({ job })
    for (const text of [job.title, job.company, job.location, job.term, job.pay,
      job.workAuthorization, job.matchSummary, ...job.description, ...job.requirements]) {
      assert.ok(html.includes(text), text)
    }
    assert.match(html, /Nov 13, 2026/)
    assert.match(html, /Oct 1, 2026/)
    assert.match(html, /92% match/)
    assert.ok(html.includes(`href="${job.applicationUrl}"`))
    assert.match(html, /target="_blank"/)
    assert.match(html, /rel="noopener noreferrer"/)
    assert.match(html, /href="#\/jobs"/)
  })
})

test('Greenhouse shows available snapshot fields and the whole employer description', async () => {
  const imported = { ...job, source: { provider: 'greenhouse' }, deadline: null, pay: null }
  const html = await render({ job: imported })
  assert.match(html, /Greenhouse/)
  assert.match(html, /<dt>Posted<\/dt><dd>Oct 1, 2026/)
  assert.match(html, /Work authorization · employer wording<\/dt><dd><q>CPT\/OPT accepted; sponsorship available\.<\/q>/)
  assert.match(html, /View full listing and apply/)
  assert.match(html, /Job description/)
  assert.doesNotMatch(html, /Show full description/)
  assert.ok(imported.description.every(paragraph => html.includes(paragraph)))
  assert.doesNotMatch(html, /<dt>Deadline|<dt>Pay|Work arrangement not listed/)
  const missing = await render({ job: { ...imported, description: null } })
  assert.match(missing, /A description is not available for this listing/)
})

test('long Greenhouse descriptions keep the disclosure below the whole description', async () => {
  const longParagraph = 'Build reliable systems with a small team. '.repeat(20).trim()
  const description = [longParagraph, 'Experience with SQL and data analysis.']
  const imported = { ...job, source: { provider: 'greenhouse' }, description }
  const root = JSDOM.fragment(await render({ job: imported }))
  const toggle = root.querySelector('button[aria-expanded="false"]')
  const remainder = root.getElementById(toggle.getAttribute('aria-controls'))
  assert.equal(toggle.textContent, 'Show full description')
  assert.equal(remainder.hidden, true)
  assert.equal(remainder.nextElementSibling, toggle)
  const paragraphs = [...root.querySelectorAll('.job-description-paragraph')]
  assert.ok(paragraphs[0].textContent.length <= 650)
  assert.deepEqual(
    paragraphs.map(paragraph => paragraph.textContent).join(' '),
    description.join(' '),
  )
  assert.match(remainder.textContent, /Experience with SQL and data analysis/)
})

test('future story entry points are visible but unavailable without working handlers', async () => {
  const html = await render({ job })
  assert.match(html, /disabled=""[^>]*>Save to Tracker/)
  assert.match(html, /disabled=""[^>]*>See full analysis/)
  assert.match(html, /disabled=""[^>]*>View discussion/)
  assert.doesNotMatch(html, /In Tracker:|Saved successfully/)
})

test('unsafe application URLs cannot become clickable links', async () => {
  const html = await render({ job: { ...job, applicationUrl: 'javascript:alert(1)' } })
  assert.doesNotMatch(html, /href="javascript:/)
  assert.match(html, /Application link unavailable/)
})

test('details loading, error, and missing-record states do not show a previous job', async () => {
  for (const status of ['loading', 'error']) {
    const html = await render({ job, status, onRetry: () => {} })
    assert.doesNotMatch(html, /Software Engineering Intern/)
    assert.match(html, status === 'loading' ? /role="status"/ : /role="alert"/)
  }
  const missing = await render({ job: null })
  assert.match(missing, /Job not found/)
  assert.match(missing, /Back to jobs/)
})

test('a supplied match resource replaces legacy match data without enabling unrelated actions', async () => {
  const html = await render({ job, matchResource: { status: 'loading' } })
  assert.match(html, /Loading match analysis/)
  assert.doesNotMatch(html, /92% match|Your demo profile matches/)
  assert.match(html, /disabled=""[^>]*>Save to Tracker/)
  assert.match(html, /disabled=""[^>]*>View discussion/)
})

test('working match, save and discussion handlers do not produce an unavailable-action note', async () => {
  const html = await render({ job, matchResource: { status: 'loading' },
    onSaveToTracker: () => {}, onOpenDiscussion: () => {} })
  assert.doesNotMatch(html, /Some actions aren’t available/)
})
