import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { act, createElement, StrictMode, useEffect } from 'react'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'

const fixture = name => JSON.parse(readFileSync(new URL(`../mocks/${name}.json`, import.meta.url)))
const profile = fixture('profile')
const signedOutProfile = { id: 'profile-guest', revision: 1, name: '', email: '', photo: '', degree: '', major: '',
  school: '', graduationDate: '', skills: [], lookingFor: [], locations: [], workAuthorization: '' }
const applications = fixture('applications')
const posts = fixture('discussions')
const jobs = JSON.parse(readFileSync(new URL('../../back-end/data/jobs.json', import.meta.url)))
const originalFetch = globalThis.fetch
let server, dom, root, App, AppState, useAppState, currentState
let requests, matchHandler, profileHandler
let resumeReview
let applicationStore, profileStore, applicationCounter, postStore
const response = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
function match(jobId, saved = profile, changes = {}) {
  return { jobId, profileId: saved.id, profileRevision: saved.revision, score: 92,
    summary: `Mock result for saved skills: ${saved.skills.join(', ')}`,
    fitExplanation: ['A supplied fixture explanation.'], missingSkills: ['Git'], keyQualifications: ['A supplied qualification.'], ...changes }
}


function mockApplication(path, options = {}) {
  const method = options.method ?? 'GET'

  if (path === '/api/applications') {
    if (method === 'GET') {
      return Promise.resolve(response(applicationStore))
    }

    if (method === 'POST') {
      const input = JSON.parse(options.body ?? '{}')

      if (!jobs.some(job => job.id === input.jobId)) {
        return Promise.resolve(response({ error: 'Invalid application data' }, 400))
      }

      if (applicationStore.some(item => item.jobId === input.jobId)) {
        return Promise.resolve(response({ error: 'Application already exists' }, 409))
      }

      const stage = input.stage ?? 'Saved'
      const at = new Date().toISOString()
      const created = {
        id: `test-application-${++applicationCounter}`,
        jobId: input.jobId,
        stage,
        note: input.note ?? '',
        updatedAt: at,
        history: [{ stage, at }],
      }

      applicationStore.push(created)
      return Promise.resolve(response(created, 201))
    }

    return Promise.resolve(response({ error: 'Method not allowed' }, 405))
  }

  const prefix = '/api/applications/'
  const id = decodeURIComponent(path.slice(prefix.length))
  const index = applicationStore.findIndex(item => item.id === id)

  if (index === -1) {
    return Promise.resolve(response({ error: 'Application not found' }, 404))
  }

  if (method === 'GET') {
    return Promise.resolve(response(applicationStore[index]))
  }

  if (method === 'DELETE') {
    applicationStore.splice(index, 1)
    return Promise.resolve(new Response(null, { status: 204 }))
  }

  if (method === 'POST' || method === 'PATCH') {
    const change = JSON.parse(options.body ?? '{}')
    const current = applicationStore[index]
    const at = new Date().toISOString()

    const stageChanged = Object.hasOwn(change, 'stage') &&
      change.stage !== current.stage

    const updated = {
      ...current,
      ...(Object.hasOwn(change, 'stage') ? { stage: change.stage } : {}),
      ...(Object.hasOwn(change, 'note') ? { note: change.note } : {}),
      updatedAt: at,
      history: stageChanged
        ? [...current.history, { stage: change.stage, at }]
        : [...current.history],
    }

    applicationStore[index] = updated
    return Promise.resolve(response(updated))
  }

  return Promise.resolve(response({ error: 'Method not allowed' }, 405))
}

function serve(url, options = {}) {
  const path = String(url)
  if (path === '/api/roles') return Promise.resolve(response(fixture('roles')))
  if (path === '/api/login') {
    const { email } = JSON.parse(options.body)
    profileStore = { ...profile, id: 'profile-second-account', email }
    return Promise.resolve(response({ profile: profileStore }))
  }
  if (path === '/api/resume/review') return Promise.resolve(response(resumeReview, resumeReview ? 200 : 404))
  if (path === '/api/logout') return Promise.resolve(response({ ok: true, profile: signedOutProfile }))
  if (path === '/api/profile') {
    if (options.method === 'POST') {
      const nextProfile = JSON.parse(options.body)
      profileStore = {
        ...nextProfile,
        id: profileStore.id,
        revision: profileStore.revision + 1,
      }
      return Promise.resolve(response(profileStore))
    }
    return profileHandler()
  }

  if (path === '/api/applications' || path.startsWith('/api/applications/')) {
    return mockApplication(path, options)
  }
  if (path === '/api/discussions') return Promise.resolve(response(postStore))
  if (path.startsWith('/api/discussions/') && options.method === 'POST') {
    const post = { ...JSON.parse(options.body), id: 'test-post-' + crypto.randomUUID(),
      jobId: decodeURIComponent(path.slice('/api/discussions/'.length)), author: profileStore.name,
      createdAt: new Date().toISOString() }
    postStore.unshift(post)
    return Promise.resolve(response(post, 201))
  }
  if (path === '/api/jobs') return Promise.resolve(response(jobs))
  if (path.startsWith('/api/jobs/')) return Promise.resolve(response(jobs.find(job => path === `/api/jobs/${job.id}`) ?? null))
  if (path.startsWith('/api/matches/')) {
    const identity = JSON.parse(options.body).profile
    const request = { jobId: decodeURIComponent(path.slice('/api/matches/'.length)), profile: { ...profileStore, ...identity }, options }
    requests.push(request)
    return matchHandler(request)
  }
  return Promise.resolve(response(null, 404))
}
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)), server: { middlewareMode: true, hmr: false, watch: null }, logLevel: 'silent' })
  ;({ default: App } = await server.ssrLoadModule('/src/App.jsx'))
  ;({ default: AppState } = await server.ssrLoadModule('/src/data/AppState.jsx'))
  ;({ useAppState } = await server.ssrLoadModule('/src/data/useAppState.js'))
})
beforeEach(async () => {
  dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/#/jobs' })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  dom.window.scrollTo = () => {}
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  requests = []
  applicationStore = structuredClone(applications)
  postStore = structuredClone(posts)
  profileStore = structuredClone(profile)
  resumeReview = null
  applicationCounter = 0

  profileHandler = () => Promise.resolve(response(profileStore))
  matchHandler = request => Promise.resolve(response(match(request.jobId, request.profile)))
  globalThis.fetch = serve
  const { createRoot } = await import('react-dom/client')
  root = createRoot(document.getElementById('root'))
})
afterEach(async () => {
  await act(async () => root.unmount())
  dom.window.close()
  globalThis.fetch = originalFetch
  delete globalThis.window
  delete globalThis.document
  delete globalThis.IS_REACT_ACT_ENVIRONMENT
})
after(async () => { await server.close() })
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
async function waitFor(check) {
  for (let attempt = 0; attempt < 60; attempt++) { if (check()) return; await act(tick) }
  assert.fail(`Expected UI/state did not appear: ${document.body.textContent}`)
}
function Capture() {
  const state = useAppState()
  useEffect(() => { currentState = state }, [state])
  return null
}
async function mount(route = '/jobs') {
  window.history.replaceState(null, '', `#${route}`)
  await act(async () => root.render(createElement(StrictMode, null, createElement(AppState, null, createElement(Capture), createElement(App)))))
}
async function navigate(route) { await act(async () => { window.location.hash = `#${route}`; await tick() }) }
async function click(element) { assert.ok(element, 'Expected clickable control'); await act(async () => { element.click(); await tick() }) }
const button = text => Array.from(document.querySelectorAll('button')).find(item => item.textContent.trim() === text)
const stageOptions = () => [...document.querySelectorAll('dialog input[type="radio"]')]
const selectedStage = () => stageOptions().find(option => option.checked)?.value
async function type(element, value, key) {
  assert.ok(element)
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(element, value)
    element.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    if (key) element.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true }))
    await tick()
  })
}
const detailRoute = index => `/jobs/${encodeURIComponent(jobs[index].id)}`
const contains = text => document.body.textContent.includes(text)

test('a saved resume review shows each skill and source excerpt once', async () => {
  const education = 'MS Computer Science, Example University (2018)'
  const evidence = 'Python, React'
  const found = (value, quote) => ({ value, evidence: quote, status: 'found' })
  resumeReview = {
    profileRevision: profile.revision,
    resumeUpdatedAt: '2026-12-06T20:00:00Z',
    degree: found('MS', education),
    major: found('Computer Science', education),
    school: found('Example University', education),
    graduationDate: found('2018', education),
    workAuthorization: { value: '', evidence: '', status: 'unknown' },
    skills: [found('Python', evidence), found('React', evidence), found(' python ', evidence)],
  }
  await mount('/profile')
  await waitFor(() => Boolean(button('Save reviewed profile')))
  const skills = document.querySelector('#review-skills')
  assert.equal(skills.value, 'Python, React')
  assert.equal(document.querySelector('#review-degree').value, 'MS')
  assert.equal(document.querySelector('#review-workAuthorization').value, profile.workAuthorization)
  const excerpts = document.querySelector('details')
  assert.equal(excerpts.open, false)
  assert.deepEqual([...excerpts.querySelectorAll('li')].map(item => item.textContent), [education, evidence])

  await type(skills, 'Python, React, python, SQL')
  await click(button('Save reviewed profile'))
  await waitFor(() => contains('Profile updated from your resume review.'))
  assert.deepEqual(currentState.profile.skills, ['Python', 'React', 'SQL'])
})

test('reviewing an active resume uses its own action in the upload form', async () => {
  const submissions = []
  globalThis.fetch = (path, options = {}) => {
    if (options.method === 'POST') submissions.push(path)
    if (path === '/api/resume') return Promise.resolve(response({ filename: 'example.pdf', status: 'active' }))
    if (path === '/api/resume/review' && options.method === 'POST') {
      return Promise.resolve(response({ error: 'Resume review is unavailable.' }, 503))
    }
    return serve(path, options)
  }
  await mount('/profile')
  await waitFor(() => button('Review resume fields'))
  const upload = button('Upload resume')
  const review = button('Review resume fields')
  assert.ok(upload.form)
  assert.ok(review.form === upload.form, 'Review and Upload should share the resume form')
  assert.equal(upload.type, 'submit')
  assert.equal(review.type, 'button')
  await click(review)
  await waitFor(() => contains('Resume review is unavailable.'))
  assert.deepEqual(submissions, ['/api/resume/review'])
})

test('an exhausted AI quota explains the pause and leaves manual profile editing available', async () => {
  const error = 'AI features are paused because the Gemini quota has run out. You can still edit and save your profile by hand.'
  const quota = () => Promise.resolve(response({ code: 'AI_QUOTA_EXCEEDED', error }, 429))
  globalThis.fetch = (path, options = {}) => {
    if (path === '/api/resume') return Promise.resolve(response({ filename: 'example.pdf', status: 'active' }))
    if (path === '/api/resume/review' && options.method === 'POST') return quota()
    return serve(path, options)
  }
  await mount('/profile')
  await waitFor(() => button('Review resume fields'))
  await click(button('Review resume fields'))
  await waitFor(() => document.querySelector('dialog[open]'))
  assert.ok(document.querySelector('dialog').textContent.includes('Resume parsing is temporarily unavailable'))
  assert.ok(document.querySelector('dialog').textContent.includes(error))
  assert.equal(document.querySelector('.profile [role="alert"]'), null)
  await click(button('Close'))
  assert.equal(document.querySelector('dialog'), null)
  assert.equal(document.activeElement, button('Review resume fields'))
  assert.ok(contains('Active resume: example.pdf'))

  await click(button('Review resume fields'))
  await waitFor(() => document.querySelector('dialog[open]'))
  await click(button('Edit Profile'))
  await waitFor(() => window.location.hash === '#/profile/edit' && !document.querySelector('dialog'))

  matchHandler = ({ options }) => JSON.parse(options.body).generate ? quota()
    : Promise.resolve(response({ code: 'MATCH_NOT_GENERATED', error: 'Not generated' }, 404))
  await navigate(detailRoute(0))
  await waitFor(() => button('See full analysis'))
  await click(button('See full analysis'))
  await waitFor(() => document.querySelector('.job-match-dialog [role="alert"]')?.textContent.includes(error))
})

test('Tracker keeps two previews per stage, expands real records and explains an empty filter', async () => {
  applicationStore = jobs.slice(0, 4).map((job, index) => ({ ...applications[0], id: 'preview-' + index, jobId: job.id, stage: 'Saved' }))
  await mount('/tracker')
  await waitFor(() => Boolean(button('View Details')))
  const saved = [...document.querySelectorAll('.tracker > section')].find(section => section.querySelector('h3')?.textContent.includes('Saved'))
  const total = applicationStore.length
  assert.equal(saved.querySelectorAll('h4').length, Math.min(2, total))
  if (total > 2) {
    await click([...saved.querySelectorAll('button')].find(item => item.textContent.includes('more')))
    assert.equal(saved.querySelectorAll('h4').length, total)
    await click(button('Show less'))
    assert.equal(saved.querySelectorAll('h4').length, 2)
  }
  await act(async () => {
    document.querySelector('select').value = 'Offer'
    document.querySelector('select').dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  assert.ok(contains('No applications in this stage.'))
})


test('Tracker displays a clear empty state with no applications', async () => {
  applicationStore = []

  await mount('/tracker')

  await waitFor(() =>
    contains('No tracked applications yet.')
  )

  const tracker = document.querySelector('.tracker')

  assert.ok(tracker)

  assert.equal(
    tracker.querySelector('.tracker-total strong').textContent,
    '0'
  )

  assert.equal(
    tracker.querySelectorAll('.tracker-card').length,
    0
  )

  assert.equal(
    tracker.querySelectorAll('.tracker-stage').length,
    0
  )

  assert.ok(tracker.querySelector('.tracker-empty[role="status"]'))

  assert.ok(
    contains('Save a job to get started.')
  )

  assert.equal(
    tracker.querySelectorAll('select').length,
    2
  )
})

test('Tracker preserves sorting and View Details behavior after the layout update', async () => {
  applicationStore = jobs.slice(0, 3).map((job, index) => ({
    ...applications[0],
    id: 'tracker-layout-' + index,
    jobId: job.id,
    stage: 'Saved',
    updatedAt: `2026-11-0${index + 1}T12:00:00.000Z`,
  }))

  await mount('/tracker')

  await waitFor(() =>
    Boolean(button('View Details'))
  )

  const titles = () =>
    [...document.querySelectorAll('.tracker-card h4')]
      .map(heading => heading.textContent)

  assert.deepEqual(titles(), [
    jobs[0].title,
    jobs[1].title,
  ])

  const sort = document.querySelectorAll(
    '.tracker-controls select'
  )[1]

  await act(async () => {
    sort.value = 'updated'
    sort.dispatchEvent(
      new window.Event('change', { bubbles: true })
    )
  })

  assert.deepEqual(titles(), [
    jobs[2].title,
    jobs[1].title,
  ])

  await click(button('View Details'))

  await waitFor(() =>
    contains('Application Details')
  )

  assert.ok(contains(jobs[2].title))
})


test('stage dialog cancels safely, retains a failed choice and prevents duplicate writes', async () => {
  const saved = applications[0]
  await mount('/tracker?application=' + saved.id)
  await waitFor(() => contains('Application Details'))
  assert.equal(Boolean(document.querySelector('main main')), false)
  const trigger = button('Update Stage')
  assert.ok(trigger); trigger.focus()
  await click(trigger)
  assert.ok(document.querySelector('dialog[open]'))
  assert.deepEqual(stageOptions().map(option => option.value), ['Saved', 'Preparing', 'Applied', 'Interview', 'Rejected', 'Offer'])
  assert.equal(selectedStage(), saved.stage)
  assert.equal(button('Update').disabled, true)
  const chooseOffer = () => click(stageOptions().find(option => option.value === 'Offer'))
  await chooseOffer()
  assert.deepEqual(stageOptions().filter(option => option.checked).map(option => option.value), ['Offer'])
  await click(button('Cancel'))
  assert.equal(currentState.applications[0].stage, saved.stage)
  assert.equal(document.activeElement, trigger)
  assert.equal(document.body.style.overflow, '')
  await click(trigger)
  assert.equal(selectedStage(), saved.stage)
  await chooseOffer()
  const send = globalThis.fetch, pending = deferred()
  let writes = 0
  globalThis.fetch = (url, options = {}) => {
    if (String(url).endsWith('/' + saved.id) && options.method === 'POST') { writes++; return pending.promise }
    return send(url, options)
  }
  await click(button('Update'))
  assert.equal(button('Updating…').disabled, true)
  assert.equal(writes, 1)
  await act(async () => pending.resolve(response({ error: 'Stage unavailable' }, 503)))
  await waitFor(() => contains('Stage unavailable'))
  assert.equal(selectedStage(), 'Offer')
  assert.equal(currentState.applications[0].stage, saved.stage)
  globalThis.fetch = send
  await click(button('Update'))
  await waitFor(() => !document.querySelector('dialog'))
  assert.equal(currentState.applications[0].stage, 'Offer')
  assert.equal(currentState.applications[0].history.length, saved.history.length + 1)
})

test('note failures retain drafts and removal requires a cancellable modal confirmation', async () => {
  const saved = applications[0]
  await mount('/tracker?application=' + saved.id)
  await waitFor(() => contains('Application Details'))
  const note = document.querySelector('textarea')
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(note, 'Keep my draft')
    note.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  const send = globalThis.fetch
  globalThis.fetch = (url, options = {}) => options.method === 'POST' && String(url).endsWith('/' + saved.id)
    ? Promise.resolve(response({ error: 'Note unavailable' }, 503)) : send(url, options)
  await click(button('Save Note'))
  await waitFor(() => contains('Note unavailable'))
  assert.equal(note.value, 'Keep my draft')
  assert.equal(currentState.applications[0].note, saved.note)
  globalThis.fetch = send
  await click(button('Save Note'))
  assert.equal(currentState.applications[0].note, 'Keep my draft')
  await click(button('Clear Note'))
  assert.equal(currentState.applications[0].note, '')
  await click(button('Remove Application'))
  const dialog = document.querySelector('dialog[open]')
  assert.ok(dialog)
  await act(async () => dialog.dispatchEvent(new window.Event('cancel', { cancelable: true })))
  assert.ok(currentState.applications.some(item => item.id === saved.id))
  await click(button('Remove Application'))
  await click(button('Yes, remove'))
  await waitFor(() => contains('My Tracker'))
  assert.ok(!currentState.applications.some(item => item.id === saved.id))
  assert.equal(document.activeElement === document.querySelector('.tracker h1'), true,
    `Expected Tracker heading focus, got ${document.activeElement.tagName}; heading present: ${Boolean(document.querySelector('.tracker h1'))}`)
})

test('January sample deadlines agree across Home, Deadlines, Browse, and Job Details', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-02T16:00:00Z') })
  const dates = selector => [...document.querySelectorAll(selector)].map(element => element.textContent)
  const expected = ['Jan 13, 2027', 'Jan 16, 2027']
  const day = number => [...document.querySelectorAll('.home-calendar-day')]
    .find(item => item.firstElementChild.textContent === String(number))
  await mount('/home')
  await waitFor(() => document.querySelector('.home'))
  await click(button('Next'))
  await waitFor(() => document.querySelector('.home-calendar-nav h3').textContent === 'January 2027')
  assert.match(day(13).getAttribute('aria-label'), /January 13, 2027, 1 deadline/)
  assert.match(day(16).getAttribute('aria-label'), /January 16, 2027, 1 deadline/)
  await click(day(13))
  const brightspaceDeadline = document.querySelector('.home-deadline')
  assert.match(brightspaceDeadline.textContent, /Software Engineering Intern/)
  assert.match(brightspaceDeadline.textContent, /Brightspace Labs/)
  assert.match(brightspaceDeadline.textContent, new RegExp(applications.find(item => item.jobId === jobs[0].id).stage))
  await click(brightspaceDeadline)
  await waitFor(() => contains('Application Details'))
  assert.ok(contains('Brightspace Labs'))
  await click(button('Back to Tracker'))
  await click(button('Next'))
  assert.equal(document.querySelector('.home-deadline'), null)
  await click(button('Previous'))
  await click(day(16))
  assert.match(document.querySelector('.home-deadline').textContent, /Data Analyst Intern/)
  await click(button('Previous'))
  assert.equal(document.querySelector('.home-deadline'), null)

  await navigate('/deadlines')
  await waitFor(() => button('This month'))
  await click(button('This month'))
  assert.deepEqual(dates('.deadline-row'), [])
  await click(button('All'))
  assert.deepEqual(dates('.deadline-row > span:first-child'), expected)

  await navigate('/jobs')
  const listing = () => document.querySelector(`.job-card[href="#${detailRoute(0)}"] time`)
  await waitFor(listing)
  assert.equal(listing().textContent, `Due ${expected[0]}`)
  await navigate(detailRoute(0))
  await waitFor(() => document.querySelector('dt'))
  const deadline = [...document.querySelectorAll('dt')].find(label => label.textContent === 'Deadline')
  assert.equal(deadline.nextElementSibling.textContent, expected[0])
})

test('deadline tabs exclude yesterday, retain today, and respect week/month boundaries', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-19T16:00:00Z') })
  const deadlines = ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-30', '2026-12-01', null, '2026-11-20']
  const catalog = jobs.map((job, index) => ({ ...job, deadline: deadlines[index] }))
  applicationStore = catalog.map((job, index) => ({ ...applications[0], id: `deadline-${index}`, jobId: job.id, stage: 'Saved' }))
  applicationStore[8].stage = 'Offer'
  applicationStore.push({ ...applicationStore[8], id: 'rejected', stage: 'Rejected' })
  globalThis.fetch = (url, options) => String(url) === '/api/jobs' ? Promise.resolve(response(catalog)) : serve(url, options)
  await mount('/deadlines')
  await waitFor(() => document.querySelector('.deadlines'))
  const dates = () => [...document.querySelectorAll('.deadline-row')].map(row => row.firstElementChild.textContent)
  assert.deepEqual(dates(), ['Nov 19, 2026', 'Nov 20, 2026', 'Nov 21, 2026'])
  assert.match(document.querySelector('.deadline-row').textContent, /Today/)
  assert.match(document.querySelectorAll('.deadline-row')[1].textContent, /1 day left/)
  await click(button('This month'))
  assert.deepEqual(dates(), ['Nov 19, 2026', 'Nov 20, 2026', 'Nov 21, 2026', 'Nov 22, 2026', 'Nov 30, 2026'])
  await click(button('All'))
  assert.deepEqual(dates(), ['Nov 19, 2026', 'Nov 20, 2026', 'Nov 21, 2026', 'Nov 22, 2026', 'Nov 30, 2026', 'Dec 1, 2026'])
  await click([...document.querySelectorAll('.deadline-row')].at(-1))
  assert.equal(document.querySelector('h2').textContent, catalog[6].title)
  await act(async () => currentState.updateApplication('deadline-6', { stage: 'Offer' }))
  await click(button('Back to Tracker'))
  assert.equal(dates().length, 5, 'Stage changes must update the same deadline list')
  context.mock.timers.setTime(Date.parse('2027-12-31T16:00:00Z'))
  await click(button('This week'))
  assert.ok(contains('No deadlines in this range.'))
})

test('deadline week spans New Year while this month ends in December', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-31T16:00:00Z') })
  const deadlines = ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']
  const catalog = jobs.slice(0, deadlines.length).map((job, index) => ({ ...job, deadline: deadlines[index] }))
  applicationStore = catalog.map((job, index) => ({ ...applications[0], id: `year-${index}`, jobId: job.id, stage: 'Applied' })).reverse()
  globalThis.fetch = (url, options) => String(url) === '/api/jobs' ? Promise.resolve(response(catalog)) : serve(url, options)
  await mount('/deadlines')
  await waitFor(() => document.querySelector('.deadlines'))
  const dates = () => [...document.querySelectorAll('.deadline-row')].map(row => row.firstElementChild.textContent)
  assert.deepEqual(dates(), ['Dec 31, 2026', 'Jan 1, 2027', 'Jan 2, 2027'])
  await click(button('This month'))
  assert.deepEqual(dates(), ['Dec 31, 2026'])
  await click(button('All'))
  assert.deepEqual(dates(), ['Dec 31, 2026', 'Jan 1, 2027', 'Jan 2, 2027', 'Jan 3, 2027'])
})

test('Home refreshes recommendations for the saved profile and ignores superseded results', async () => {
  const recommendations = () => document.querySelectorAll('.home-recommendation')
  await mount('/home')
  await waitFor(() => recommendations().length === 2)
  const initialRequests = requests.length
  await act(async () => currentState.updateApplication(applications[0].id, { note: 'Follow up next week.' }))
  assert.equal(requests.length, initialRequests, 'Application edits must not refetch profile matches')

  const previous = deferred(), latest = deferred()
  matchHandler = request => (request.profile.revision === 2 ? previous : latest).promise.then(() =>
    response(match(request.jobId, request.profile, { summary: `Home profile revision ${request.profile.revision}` })))
  await act(async () => currentState.saveProfile({ ...currentState.profile, skills: ['Git'] }))
  await waitFor(() => requests.some(request => request.profile.revision === 2))
  assert.ok(contains('Loading recommendations'))
  assert.equal(recommendations().length, 0)
  await act(async () => currentState.saveProfile({ ...currentState.profile, skills: ['React'] }))
  await waitFor(() => requests.some(request => request.profile.revision === 3))
  assert.ok(requests.filter(request => request.profile.revision === 2).every(request => request.options.signal.aborted))
  await act(async () => latest.resolve())
  await waitFor(() => recommendations().length === 2)
  assert.ok(contains('Home profile revision 3'))
  await act(async () => previous.resolve())
  assert.ok(!contains('Home profile revision 2'))
  await act(async () => currentState.saveProfile({ ...currentState.profile, skills: [] }))
  await waitFor(() => contains('We need your profile information'))
  assert.equal(recommendations().length, 0)
})

test('Home uses both saved preferences when possible and explains the fallback', async () => {
  await mount('/home')
  const savePreferences = locations => act(async () => currentState.saveProfile({
    ...currentState.profile, lookingFor: ['Full-time entry-level roles'], locations,
  }))
  const links = () => [...document.querySelectorAll('.home-recommendation')].map(link => link.getAttribute('href'))
  const boston = jobs.findIndex(job => job.jobType === 'entry-level' && job.location === 'Boston, MA')
  await savePreferences(['Massachusetts'])
  await waitFor(() => links().length === 1)
  assert.deepEqual(links(), [`#${detailRoute(boston)}`])
  await savePreferences(['Hawaii'])
  await waitFor(() => contains('No jobs with matching skills fit your saved preferences'))
  assert.equal(links().length, 2)
})

test('Home, Browse, and Job Details show the same instant score and Browse sorts by it', async () => {
  const updatedMatches = deferred()
  const regenerated = new Set()
  matchHandler = request => {
    const updated = request.profile.skills.includes('Git')
    const score = request.jobId === jobs[0].id ? (updated ? 81 : 71)
      : request.jobId === jobs[1].id ? 75 : null
    if (JSON.parse(request.options.body).generate) regenerated.add(request.jobId)
    return (updated ? updatedMatches.promise : Promise.resolve()).then(() => {
      const source = regenerated.has(request.jobId) ? undefined : 'skills'
      return response(match(request.jobId, request.profile, { score, source }))
    })
  }
  const jobLink = `[href="#${detailRoute(0)}"]`
  const label = selector => document.querySelector(selector)?.textContent
  const homeScore = `.home-recommendation${jobLink} .home-job-match`
  const browseScore = `.job-card${jobLink} .job-match`
  const detailScore = '.job-match-summary .job-match'
  const firstJob = () => document.querySelector('.job-card')?.getAttribute('href')

  await mount('/home')
  await waitFor(() => label(homeScore) === '71% match')
  await navigate('/jobs')
  await waitFor(() => label(browseScore) && label(browseScore) !== 'Loading match…')
  assert.equal(label(browseScore), '71% match')
  assert.equal(firstJob(), `#${detailRoute(1)}`)
  assert.equal(label(`.job-card[href="#${detailRoute(2)}"] .job-match`), 'Match not available')
  await navigate(detailRoute(0))
  await waitFor(() => label(detailScore) === '71% match')

  await navigate('/jobs')
  await waitFor(() => label(browseScore) === '71% match')
  await act(async () => currentState.saveProfile({ ...currentState.profile, skills: [...profile.skills, 'Git'] }))
  assert.equal(label(browseScore), 'Loading match…')
  await act(async () => updatedMatches.resolve())
  await waitFor(() => label(browseScore) === '81% match')
  assert.equal(firstJob(), `#${detailRoute(0)}`)
  assert.equal(regenerated.size, 0, 'Saving a profile must not generate analyses')

  await navigate(detailRoute(0))
  await waitFor(() => Boolean(button('See full analysis')))
  await click(button('See full analysis'))
  await waitFor(() => document.querySelector('dialog')?.textContent.includes('81% match'))
  await navigate('/jobs')
  await waitFor(() => label(browseScore) === '81% match')
  assert.equal(firstJob(), `#${detailRoute(0)}`)
  await navigate('/home')
  await waitFor(() => label(homeScore) === '81% match')
  await navigate(detailRoute(0))
  await waitFor(() => label(detailScore) === '81% match')
})

test('match starts loading and a network failure is retryable without leaving a loading state', async () => {
  const pending = deferred()
  matchHandler = () => pending.promise
  await mount(detailRoute(0))
  await waitFor(() => requests.length === 1)
  assert.ok(contains('Loading match analysis'))
  await act(async () => pending.resolve(response({ error: 'offline' }, 503)))
  await waitFor(() => Boolean(button('Try again')))
  assert.ok(!contains('Loading match analysis'))
  const retry = deferred()
  matchHandler = () => retry.promise
  await click(button('Try again'))
  await waitFor(() => requests.length === 2)
  assert.ok(contains('Loading match analysis'))
  await act(async () => retry.resolve(response(match(jobs[0].id))))
  await waitFor(() => Boolean(button('See full analysis')))
  assert.equal(requests[1].options.method, 'POST')
  assert.equal(requests[1].profile.id, profile.id)
})

test('optional analysis can fail and retry without hiding the instant skills score', async () => {
  let generations = 0
  matchHandler = request => {
    const body = JSON.parse(request.options.body)
    assert.deepEqual(body.profile, { id: profile.id, revision: profile.revision })
    if (body.generate && ++generations === 1) {
      return Promise.resolve(response({ error: 'Match analysis is unavailable. Try again.' }, 503))
    }
    return Promise.resolve(response(match(request.jobId, request.profile, {
      score: 67, source: generations >= 2 ? undefined : 'skills',
    })))
  }
  await mount('/jobs')
  await waitFor(() => contains('67% match'))
  await navigate(detailRoute(0))
  await waitFor(() => Boolean(button('See full analysis')))
  assert.equal(generations, 0)
  await click(button('See full analysis'))
  await waitFor(() => document.querySelector('dialog [role="alert"]'))
  assert.equal(document.querySelector('.job-match-summary .job-match').textContent, '67% match')
  await click(button('Try again'))
  await waitFor(() => document.querySelector('dialog')?.textContent.includes('67% match'))
  await click(document.querySelector('[aria-label="Close match analysis"]'))
  await navigate('/jobs')
  await waitFor(() => contains('67% match'))
  assert.equal(generations, 2)
})

test('returning to Browse hides previous scores while checking the current results', async () => {
  const jobScore = () => document.querySelector(`.job-card[href="#${detailRoute(0)}"] .job-match`)?.textContent
  await mount('/jobs')
  await waitFor(() => jobScore() === '92% match')
  await navigate(detailRoute(0))
  await waitFor(() => Boolean(button('See full analysis')))

  const current = deferred()
  matchHandler = () => current.promise.then(() => response({ code: 'MATCH_NOT_GENERATED' }, 404))
  await navigate('/jobs')
  assert.equal(jobScore(), 'Loading match…')
  await act(async () => current.resolve())
  await waitFor(() => jobScore() === 'Match not available')
})

test('match lookup failures are distinguishable from unscored jobs', async () => {
  matchHandler = () => Promise.resolve(response({ error: 'Match lookup unavailable' }, 503))
  await mount('/home')
  await waitFor(() => contains('Could not load recommendations. Refresh to try again.'))
  assert.ok(!contains('No recommendations yet.'))

  matchHandler = request => Promise.resolve(
    request.jobId === jobs[2].id ? response(match(request.jobId, request.profile, { score: 0 }))
      : request.jobId === jobs[1].id ? response({ error: 'Match lookup unavailable' }, 503)
        : response({ code: 'MATCH_NOT_GENERATED' }, 404),
  )
  await navigate('/jobs')
  const cards = () => [...document.querySelectorAll('.job-card')]
  const label = index => document.querySelector(`.job-card[href="#${detailRoute(index)}"] .job-match`)?.textContent
  await waitFor(() => label(2) === '0% match')
  assert.equal(label(0), 'Match not available')
  assert.equal(label(1), 'Could not load match')
  assert.equal(cards()[0].getAttribute('href'), `#${detailRoute(2)}`)

  matchHandler = request => Promise.resolve(response(match(request.jobId, request.profile, { score: 0 })))
  await navigate('/home')
  await waitFor(() => contains('None of the current listings match your saved skills yet.'))
  assert.equal(document.querySelector('.home [role="status"] a')?.getAttribute('href'), '#/jobs')
})

test('switching accounts discards pending Browse results even when profile revisions match', async () => {
  const previous = deferred()
  matchHandler = request => request.profile.id === profile.id
    ? previous.promise.then(() => response(match(request.jobId, request.profile, { score: 98 })))
    : Promise.resolve(response(match(request.jobId, request.profile, { score: 17 })))
  await mount('/jobs')
  await waitFor(() => requests.some(request => request.profile.id === profile.id))
  const oldRequests = [...requests]
  await act(async () => currentState.logIn('second-match-account@example.test', 'synthetic-password'))
  await waitFor(() => contains('17% match'))
  assert.ok(oldRequests.every(request => request.options.signal.aborted))
  await act(async () => previous.resolve())
  assert.ok(contains('17% match'))
  assert.ok(!contains('98% match'))
})

test('switching jobs aborts the previous match and hides its score until the new result arrives', async () => {
  const later = deferred()
  await mount(detailRoute(0))
  await waitFor(() => Boolean(button('See full analysis')))
  matchHandler = () => later.promise
  await navigate(detailRoute(1))
  await waitFor(() => requests.length === 2)
  assert.ok(contains('Loading match analysis'))
  assert.ok(!contains('Mock result for saved skills:'))
  assert.equal(requests[0].options.signal.aborted, true)
  await act(async () => later.resolve(response(match(jobs[1].id, profile, { summary: 'The second job result.' }))))
  await waitFor(() => contains('The second job result.'))
})

test('an obsolete old-job response cannot replace a newer job result', async () => {
  const old = deferred()
  matchHandler = () => old.promise
  await mount(detailRoute(0))
  await waitFor(() => requests.length === 1)
  matchHandler = request => Promise.resolve(response(match(request.jobId, request.profile, { summary: 'Current job result.' })))
  await navigate(detailRoute(1))
  await waitFor(() => contains('Current job result.'))
  await act(async () => old.resolve(response(match(jobs[0].id, profile, { summary: 'Obsolete job result.' }))))
  assert.ok(contains('Current job result.'))
  assert.ok(!contains('Obsolete job result.'))
})

test('Cancel preserves saved profile while Save refreshes analysis for its new revision', async () => {
  await mount(detailRoute(0))
  await waitFor(() => Boolean(button('See full analysis')))
  await navigate('/profile/edit')
  await waitFor(() => Boolean(document.querySelector('input[name="name"]')))
  await type(Array.from(document.querySelectorAll('label')).find(label => label.textContent.trim() === 'Add a skill')?.querySelector('input'), 'Git')
  const skillInput = Array.from(document.querySelectorAll('label')).find(label => label.textContent.trim() === 'Add a skill').querySelector('input')
  await act(async () => skillInput.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  await click(button('Cancel'))
  assert.equal(currentState.profile.revision, profile.revision)
  assert.ok(!currentState.profile.skills.includes('Git'))
  await navigate('/profile/edit')
  await waitFor(() => Boolean(document.querySelector('input[name="name"]')))
  const input = Array.from(document.querySelectorAll('label')).find(label => label.textContent.trim() === 'Add a skill').querySelector('input')
  await type(input, 'Git')
  await act(async () => input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  await click(button('Save Changes'))
  assert.ok(currentState.profile.skills.includes('Git'))
  await navigate(detailRoute(0))
  await waitFor(() => Boolean(button('See full analysis')))
  assert.equal(requests.at(-1).profile.revision, profile.revision + 1)
  assert.ok(contains('Mock result for saved skills: Python, JavaScript, SQL, React, Git'))
})

test('a late retry for an older profile cannot overwrite a saved-profile result', async () => {
  matchHandler = () => Promise.resolve(response(null, 503))
  await mount(detailRoute(0))
  await waitFor(() => Boolean(button('Try again')))
  const oldRetry = deferred()
  matchHandler = () => oldRetry.promise
  await click(button('Try again'))
  await waitFor(() => requests.length === 2)
  await act(async () => currentState.saveProfile({ ...profile, skills: [...profile.skills, 'Git'] }))
  const latest = deferred()
  // A profile update can start immediately; resolve the last request independently of its saved revision.
  matchHandler = () => latest.promise
  await navigate('/profile')
  await navigate(detailRoute(0))
  await waitFor(() => requests.at(-1).profile.revision === 2)
  await act(async () => latest.resolve(response(match(jobs[0].id, { ...profile, revision: 2, skills: [...profile.skills, 'Git'] }, { summary: 'Saved profile result.' }))))
  await waitFor(() => contains('Saved profile result.'))
  await act(async () => oldRetry.resolve(response(match(jobs[0].id, profile, { summary: 'Stale retry result.' }))))
  assert.ok(contains('Saved profile result.'))
  assert.ok(!contains('Stale retry result.'))
})

for (const [name, changes] of [
  ['another job', { jobId: 'other-job' }], ['another profile', { profileId: 'other-profile' }],
  ['old profile revision', { profileRevision: 0 }], ['invalid score', { score: 101 }],
  ['malformed details', { fitExplanation: null }],
]) {
  test(`a response for ${name} is rejected before rendering analysis`, async () => {
    matchHandler = request => Promise.resolve(response(match(request.jobId, request.profile, changes)))
    await mount(detailRoute(0))
    await waitFor(() => contains('Match analysis could not be loaded.'))
    assert.equal(button('See full analysis'), undefined)
  })
}

test('a profile saved from a resume without work authorization gets scores and a reminder to add it', async () => {
  const reminder = 'Your work authorization isn’t filled in, so match scores might be off.'
  profileStore = { ...profileStore, workAuthorization: '' }
  const found = value => ({ value, evidence: value, status: 'found' })
  const unknown = { value: '', evidence: '', status: 'unknown' }
  resumeReview = { profileRevision: profile.revision, resumeUpdatedAt: '2026-12-06T20:00:00Z', degree: unknown, major: unknown,
    school: unknown, graduationDate: unknown, workAuthorization: unknown, skills: [found('Python')] }
  await mount('/profile')
  await waitFor(() => Boolean(button('Save reviewed profile')))
  assert.ok(!contains(reminder))
  await click(button('Save reviewed profile'))
  await waitFor(() => contains('Profile updated from your resume review.') && contains(reminder))
  for (const route of ['/jobs', detailRoute(0), '/home']) {
    await navigate(route)
    await waitFor(() => contains('92% match') && contains(reminder))
    assert.ok([...document.querySelectorAll('a[href="#/profile/edit"]')].some(link => link.textContent === 'Add it to your profile'))
  }
  await act(async () => { await currentState.saveProfile({ ...currentState.profile, workAuthorization: 'Canadian citizen' }) })
  await waitFor(() => contains('92% match') && !contains(reminder))
})

test('an incomplete profile offers real edit navigation without requesting a match', async () => {
  profileHandler = () => Promise.resolve(response({ ...profile, skills: [] }))
  await mount('/jobs')
  await waitFor(() => contains('Complete your profile to see match scores.'))
  assert.ok(document.querySelector('.browse-jobs a[href="#/profile/edit"]'))
  assert.equal(requests.length, 0)
  await navigate(detailRoute(0))
  await waitFor(() => Boolean(button('Complete profile')))
  assert.equal(requests.length, 0)
  await click(button('Complete profile'))
  await waitFor(() => contains('Edit Profile'))
  assert.equal(window.location.hash, '#/profile/edit')
})

test('missing startup profile shows the load error instead of an endless profile spinner', async () => {
  profileHandler = () => Promise.resolve(response(null, 404))
  await mount('/profile/edit')
  await waitFor(() => contains('Could not load CareerHive data.'))
  assert.ok(!contains('Loading profile'))
})

test('logout keeps server records and clears Browse controls without a reload', async () => {
  await mount('/jobs')
  await waitFor(() => currentState.status === 'ready' && Boolean(document.querySelector('input[type="search"]')))
  await act(async () => {
    const profileSave = currentState.saveProfile({
      ...profile,
      name: 'Edited session name',
    })

    const applicationSave = currentState.updateApplication(
      applications[0].id,
      { note: 'Edited note' }
    )

    const postSave = currentState.addPost(jobs[0].id, {
      topic: 'Interview',
      body: 'Session post',
      anonymous: true,
    })

    await Promise.all([profileSave, applicationSave, postSave])
    
  })
  const savedApplications = structuredClone(applicationStore)
  
  await type(document.querySelector('input[type="search"]'), 'Brightspace')
  await click(button('Menu'))
  await click(Array.from(document.querySelectorAll('a,button')).find(item => item.textContent.trim() === 'Log Out'))
  await waitFor(() => window.location.hash === '#/welcome')
  assert.deepEqual(currentState.profile, signedOutProfile)
  assert.deepEqual(currentState.applications, [])
  assert.deepEqual(applicationStore, savedApplications)

  assert.equal(
    applicationStore.find(
      item => item.id === applications[0].id
    ).note,
    'Edited note'
  )

  assert.deepEqual(currentState.posts, postStore)
  await navigate('/jobs')
  await waitFor(() => Boolean(document.querySelector('input[type="search"]')))
  assert.equal(document.querySelector('input[type="search"]').value, '')
})

test('a canceled StrictMode startup cannot overwrite a later saved session', async () => {
  const obsolete = deferred()
  let loads = 0
  profileHandler = () => ++loads === 1 ? obsolete.promise : Promise.resolve(response(profile))
  await mount('/profile')
  await waitFor(() => currentState.status === 'ready')
  await act(async () => currentState.saveProfile({ ...profile, name: 'Saved after startup' }))
  await act(async () => obsolete.resolve(response({ ...profile, name: 'Obsolete startup' })))
  assert.equal(currentState.profile.name, 'Saved after startup')
})

test('queued shared updates preserve earlier application changes and distinct posts', async () => {
  await mount('/profile')
  await waitFor(() => currentState.status === 'ready')
  await act(async () => {
    const stageWrite = currentState.updateApplication(
      applications[0].id, { stage: 'Applied' }
    )
    const noteWrite = currentState.updateApplication(
      applications[0].id, { note: 'Keep the new stage' }
    )

    const firstPost = currentState.addPost(jobs[0].id, {
      topic: 'Interview', body: 'First post', anonymous: false,
    })
    const secondPost = currentState.addPost(jobs[0].id, {
      topic: 'Interview', body: 'Second post', anonymous: false,
    })

    await Promise.all([stageWrite, noteWrite, firstPost, secondPost])
  })
  const updated = currentState.applications.find(item => item.id === applications[0].id)
  assert.equal(updated.stage, 'Applied')
  assert.equal(updated.note, 'Keep the new stage')
  assert.equal(currentState.posts.length, posts.length + 2)
  assert.notEqual(currentState.posts[0].id, currentState.posts[1].id)
})


test('application writes remain ordered when a later response is ready first', async () => {
  await mount('/profile')
  await waitFor(() => currentState.status === 'ready')

  const original = applications[0]
  const id = original.id
  const firstResponse = deferred()
  const secondResponse = deferred()
  const sent = []

  const previousFetch = globalThis.fetch
  globalThis.fetch = (url, options = {}) => {
    if (
      String(url) === '/api/applications/' + encodeURIComponent(id) &&
      options.method === 'POST'
    ) {
      const change = JSON.parse(options.body)
      sent.push(change)

      return Object.hasOwn(change, 'stage')
        ? firstResponse.promise
        : secondResponse.promise
    }

    return previousFetch(url, options)
  }

  let stageWrite
  let noteWrite

  await act(async () => {
    stageWrite = currentState.updateApplication(id, { stage: 'Applied' })
    noteWrite = currentState.updateApplication(id, { note: 'Keep both changes' })
    await tick()
  })

  // The second write must wait while the first is pending.
  assert.deepEqual(sent, [{ stage: 'Applied' }])

  const at = new Date().toISOString()
  const stageResult = {
    ...original,
    stage: 'Applied',
    updatedAt: at,
    history: [...original.history, { stage: 'Applied', at }],
  }

  // Make the second response ready before releasing the first.
  secondResponse.resolve(
    response({ ...stageResult, note: 'Keep both changes' })
  )

  await act(async () => { await tick() })
  assert.equal(sent.length, 1)

  firstResponse.resolve(response(stageResult))

  await act(async () => {
    await Promise.all([stageWrite, noteWrite])
  })

  assert.deepEqual(sent, [
    { stage: 'Applied' },
    { note: 'Keep both changes' },
  ])

  const saved = currentState.applications.find(item => item.id === id)
  assert.equal(saved.stage, 'Applied')
  assert.equal(saved.note, 'Keep both changes')
})


const roleInput = role => Array.from(document.querySelectorAll('label'))
  .find(label => label.textContent.trim() === role)?.querySelector('input[type="checkbox"]')

test('preferred role changes stay in the profile draft and Cancel preserves saved roles', async () => {
  await mount('/profile/edit')
  await waitFor(() => Boolean(roleInput('Internships')))
  assert.ok(roleInput('Internships'), 'Expected internship preference checkbox')
  assert.equal(roleInput('Internships').checked, true)
  assert.equal(roleInput('Full-time entry-level roles').checked, false)
  await click(roleInput('Full-time entry-level roles'))
  assert.equal(roleInput('Full-time entry-level roles').checked, true)
  assert.deepEqual(currentState.profile.lookingFor, profile.lookingFor)
  await click(button('Cancel'))
  assert.deepEqual(currentState.profile.lookingFor, profile.lookingFor)
  assert.equal(currentState.profile.revision, profile.revision)
  await navigate('/profile/edit')
  await waitFor(() => Boolean(document.querySelector('input[name="name"]')))
  assert.equal(roleInput('Full-time entry-level roles').checked, false)
})

test('saved role selections reopen correctly and can be cleared without changing other preferences', async () => {
  await mount('/profile/edit')
  await waitFor(() => Boolean(roleInput('Full-time entry-level roles')))
  assert.ok(roleInput('Full-time entry-level roles'), 'Expected entry-level preference checkbox')
  await click(roleInput('Full-time entry-level roles'))
  await click(button('Save Changes'))
  assert.deepEqual(currentState.profile.lookingFor, ['Internships', 'Full-time entry-level roles'])
  assert.equal(currentState.profile.revision, profile.revision + 1)
  assert.deepEqual(currentState.profile.skills, profile.skills)
  assert.deepEqual(currentState.profile.locations, profile.locations)
  await navigate('/profile/edit')
  await waitFor(() => Boolean(roleInput('Internships')))
  assert.equal(roleInput('Internships').checked, true)
  assert.equal(roleInput('Full-time entry-level roles').checked, true)
  await click(roleInput('Internships'))
  await click(roleInput('Full-time entry-level roles'))
  await click(button('Save Changes'))
  assert.deepEqual(currentState.profile.lookingFor, [])
  assert.deepEqual(currentState.profile.skills, profile.skills)
  assert.deepEqual(currentState.profile.locations, profile.locations)
})

test('a saved listing shows its current stage and opens the matching application', async () => {
  const saved = applications.find(item => item.jobId === jobs[0].id)
  await mount(detailRoute(0))
  await waitFor(() => Boolean(document.querySelector('a[target="_blank"]')))
  const trackerLink = () => [...document.querySelectorAll('a')].find(link => link.textContent === `In Tracker: ${currentState.applications.find(item => item.id === saved.id)?.stage}`)
  assert.ok(trackerLink(), 'Saved jobs must expose their current Tracker stage')
  assert.equal(button('Save to Tracker'), undefined)
  await click(trackerLink())
  await waitFor(() => contains('Application Details'))
  assert.ok(contains(jobs[0].title))
  assert.equal(document.querySelector('textarea').value, saved.note)
  await click(button('Update Stage'))
  assert.equal(selectedStage(), saved.stage)
  await click(button('Cancel'))
  await act(async () => currentState.updateApplication(saved.id, { stage: 'Offer' }))
  await navigate(detailRoute(0))
  await waitFor(() => Boolean(trackerLink()))
  assert.equal(trackerLink().textContent, 'In Tracker: Offer')
  await act(async () => currentState.removeApplication(saved.id))
  await waitFor(() => Boolean(button('Save to Tracker')))
  assert.equal(trackerLink(), undefined)
})

test('saving a new listing links directly to its application with the selected stage and note', async () => {
  const job = jobs.find(job => !applications.some(item => item.jobId === job.id))
  await mount(`/jobs/${job.id}`)
  await waitFor(() => Boolean(button('Save to Tracker')))
  await click(button('Save to Tracker'))
  
  await act(async () => {
    const stage = document.querySelector('#save-tracker-stage')
    stage.value = 'Preparing'
    stage.dispatchEvent(new window.Event('change', { bubbles: true }))
    const note = document.querySelector('#save-tracker-note')
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(note, 'Review the portfolio requirements.')
    note.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  await click(button('Save'))
  await waitFor(() =>
    currentState.applications.some(item => item.jobId === job.id)
  )
  const saved = currentState.applications.find(item => item.jobId === job.id)
  assert.ok(saved)
  const trackerLink = [...document.querySelectorAll('a')].find(link => link.textContent === 'In Tracker: Preparing')
  assert.ok(trackerLink, 'A successful save must replace the save action with a selected-application link')
  assert.equal(trackerLink.getAttribute('href'), `#/tracker?application=${encodeURIComponent(saved.id)}`)
  assert.equal(button('Save to Tracker'), undefined)
  await click(trackerLink)
  await waitFor(() => contains('Application Details'))
  assert.ok(contains(job.title))
  await click(button('Update Stage'))
  assert.equal(selectedStage(), 'Preparing')
  await click(button('Cancel'))
  assert.equal(document.querySelector('textarea').value, 'Review the portfolio requirements.')
  await click(button('Back to Tracker'))
  await waitFor(() => contains('My Tracker'))
  await navigate('/tracker?stage=Applied')
  await waitFor(() => document.querySelector('select')?.value === 'Applied')
  await navigate('/tracker?application=missing-application')
  await waitFor(() => contains('My Tracker') && document.querySelector('select')?.value === 'All')
})


test('failed Tracker removal keeps the application and shows an error', async () => {
  const saved = applications[0]
  const original = globalThis.fetch

  globalThis.fetch = (url, options = {}) => {
    if (
      String(url) === `/api/applications/${encodeURIComponent(saved.id)}` &&
      options.method === 'DELETE'
    ) {
      return Promise.resolve(
        response({ error: 'Test deletion failed' }, 500)
      )
    }
    return original(url, options)
  }

  dom.window.confirm = () => true

  await mount(`/tracker?application=${encodeURIComponent(saved.id)}`)
  await waitFor(() => contains('Application Details'))

  const removeButton = [...document.querySelectorAll('button')]
    .find(item => /remove/i.test(item.textContent))

  await click(removeButton)
  await click(button('Yes, remove'))
  await waitFor(() => contains('Test deletion failed'))

  assert.ok(contains('Application Details'))
  assert.ok(
    currentState.applications.some(item => item.id === saved.id)
  )
})

async function logInFromListing() {
  await waitFor(() => document.querySelector('#login-email'))
  await type(document.querySelector('#login-email'), 'student@example.test')
  await type(document.querySelector('#login-password'), 'example-password')
  await click(button('Log In'))
  await waitFor(() => document.querySelector('#job-title'))
}

test('a guest can sign in from a job and explicitly save that same job', async () => {
  applicationStore = []
  profileStore = structuredClone(signedOutProfile)
  await mount(detailRoute(1))
  const link = () => document.querySelector('.job-actions a[href^="#/login"]')
  await waitFor(link)
  assert.equal(link().textContent, 'Sign in to save')
  assert.equal(button('Save to Tracker'), undefined)
  assert.equal(document.querySelector('#save-tracker-note'), null)
  await click(link())
  await logInFromListing()
  assert.equal(window.location.hash, '#' + detailRoute(1))
  assert.equal(document.querySelector('#job-title').textContent, jobs[1].title)
  assert.equal(applicationStore.length, 0)
  await click(button('Save to Tracker'))
  await click(button('Save'))
  await waitFor(() => contains('In Tracker: Saved'))
  assert.deepEqual(applicationStore.map(item => item.jobId), [jobs[1].id])
})

for (const outcome of ['same account', 'another account', 'back without logging in']) {
  test(`after a 401, only the original account can resume the draft — ${outcome}`, async () => {
    const sameAccount = outcome === 'same account'
    applicationStore = []
    if (sameAccount) profileStore.id = 'profile-second-account'
    const original = globalThis.fetch
    globalThis.fetch = (url, options = {}) => {
      if (String(url) === '/api/applications' && options.method === 'POST') {
        return Promise.resolve(response({ error: 'Please sign in to save jobs.' }, 401))
      }
      return original(url, options)
    }
    await mount(detailRoute(0))
    await waitFor(() => button('Save to Tracker'))
    await click(button('Save to Tracker'))
    await act(async () => {
      const stage = document.querySelector('#save-tracker-stage')
      stage.value = 'Preparing'
      stage.dispatchEvent(new window.Event('change', { bubbles: true }))
      const note = document.querySelector('#save-tracker-note')
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(note, 'Private draft')
      note.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await click(button('Save'))
    await waitFor(() => contains('Please sign in again'))
    assert.equal(document.activeElement, button('Sign in to save'))
    assert.equal(button('Save to Tracker').disabled, true)
    globalThis.fetch = original
    await click(button('Sign in to save'))
    await waitFor(() => document.querySelector('#login-email'))
    assert.equal(window.location.hash, '#/login?jobId=' + encodeURIComponent(jobs[0].id))
    if (outcome === 'back without logging in') {
      await click(document.querySelector('.auth-back'))
      await waitFor(() => document.querySelector('#job-title'))
    } else {
      await logInFromListing()
    }
    assert.equal(window.location.hash, '#' + detailRoute(0))
    assert.equal(applicationStore.length, 0)
    if (outcome === 'back without logging in') {
      assert.equal(document.querySelector('#save-tracker-note'), null)
      assert.equal(button('Save to Tracker'), undefined)
      assert.ok(contains('Sign in to save'))
      return
    }
    if (!sameAccount) {
      assert.equal(document.querySelector('#save-tracker-note'), null)
      await click(button('Save to Tracker'))
      assert.equal(document.querySelector('#save-tracker-stage').value, 'Saved')
      assert.equal(document.querySelector('#save-tracker-note').value, '')
      return
    }
    assert.equal(document.querySelector('#save-tracker-stage').value, 'Preparing')
    assert.equal(document.querySelector('#save-tracker-note').value, 'Private draft')
    await click(button('Save'))
    await waitFor(() => contains('In Tracker: Preparing'))
    assert.equal(applicationStore.length, 1)
    assert.equal(applicationStore[0].note, 'Private draft')
  })
}

test('failed Save to Tracker preserves the selected stage and note draft', async () => {
  const job = jobs.find(item =>
    !applications.some(application => application.jobId === item.id)
  )

  const original = globalThis.fetch

  globalThis.fetch = (url, options = {}) => {
    if (
      String(url) === '/api/applications' &&
      options.method === 'POST'
    ) {
      return Promise.resolve(
        response({ error: 'Test save failed' }, 500)
      )
    }
    return original(url, options)
  }

  await mount(`/jobs/${encodeURIComponent(job.id)}`)
  await waitFor(() => Boolean(button('Save to Tracker')))
  await click(button('Save to Tracker'))

  await act(async () => {
    const stage = document.querySelector('#save-tracker-stage')
    stage.value = 'Preparing'
    stage.dispatchEvent(new dom.window.Event('change', { bubbles: true }))

    const note = document.querySelector('#save-tracker-note')
    Object.getOwnPropertyDescriptor(
      dom.window.HTMLTextAreaElement.prototype, 'value'
    ).set.call(note, 'Important draft note')
    note.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })

  await click(button('Save'))
  await waitFor(() => contains('Test save failed'))

  assert.equal(
    document.querySelector('#save-tracker-stage').value,
    'Preparing'
  )
  assert.equal(
    document.querySelector('#save-tracker-note').value,
    'Important draft note'
  )
  assert.equal(
    currentState.applications.some(item => item.jobId === job.id),
    false
  )
})


for (const { route, selector } of [
  { route: '/home', selector: '.home-deadline' },
  { route: '/deadlines', selector: '.deadline-row' },
]) {
  test(`failed removal from ${route} keeps Application Details open`, async () => {
    const saved = applications[0]
    const savedJob = jobs.find(job => job.id === saved.jobId)
    const originalDeadline = savedJob.deadline
    const originalFetch = globalThis.fetch

    // Ensure the saved application has an upcoming deadline.
    savedJob.deadline = '2099-12-31'

    globalThis.fetch = (url, options = {}) => {
      if (
        String(url).startsWith('/api/applications/') &&
        options.method === 'DELETE'
      ) {
        return Promise.resolve(
          response({ error: 'Test deletion failed' }, 500)
        )
      }

      return originalFetch(url, options)
    }

    dom.window.confirm = () => true

    try {
      if (route === '/home') {
        const now = new Date()
        const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
        const target = now.getUTCDate() === last.getUTCDate()
          ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
          : last
        savedJob.deadline = target.toISOString().slice(0, 10)
        await mount(route)
        await waitFor(() => Boolean(button('Next')))
        if (target.getUTCMonth() !== now.getUTCMonth()) await click(button('Next'))
        const day = [...document.querySelectorAll('.home-calendar-day')]
          .find(item => item.firstElementChild.textContent === String(target.getUTCDate()))
        await click(day)
      } else {
        savedJob.deadline = '2099-12-31'
        await mount(route)
        await waitFor(() => Boolean(button('All')))
        await click(button('All'))
      }

      await waitFor(() => Boolean(document.querySelector(selector)))

      const originalIds = currentState.applications.map(item => item.id)

      await click(document.querySelector(selector))
      await waitFor(() => contains('Application Details'))

      const removeButton = [...document.querySelectorAll('button')]
        .find(item => /remove/i.test(item.textContent))
       
      await click(removeButton)
      await click(button('Yes, remove'))
      await waitFor(() => contains('Test deletion failed'))

      // A failed DELETE must not close Details or remove the record.
      assert.ok(contains('Application Details'))
      assert.deepEqual(
        currentState.applications.map(item => item.id),
        originalIds
      )
    } finally {
      savedJob.deadline = originalDeadline
    }
  })
}
