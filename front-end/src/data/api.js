async function request(path) {
  const response = await fetch(path, { headers: { Accept: 'application/json' } })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('Could not load CareerHive data')
  return response.json()
}

export function getProfile() {
  return request('/api/profile')
}

export function getRoles() {
  return request('/api/roles')
}

export function saveProfile(profile) {
  return post('/api/profile', profile)
}

function resumeStatus(resume) {
  if (!resume) return null
  if (typeof resume.filename !== 'string' || resume.status !== 'active') {
    throw new Error('Could not load resume status')
  }
  return { filename: resume.filename, status: resume.status, updatedAt: resume.updatedAt }
}

export async function getResume() {
  const response = await fetch('/api/resume', { headers: { Accept: 'application/json' } })
  if (response.status === 401 || response.status === 404) return null
  if (!response.ok) throw new Error('Resume status could not be loaded.')
  return resumeStatus(await response.json())
}

export async function uploadResume(file) {
  const body = new FormData()
  body.append('resume', file)
  const response = await fetch('/api/resume', {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data?.error || 'Resume could not be uploaded.')
  const resume = resumeStatus(data)
  if (!resume) throw new Error('Resume could not be uploaded.')
  return resume
}

function reviewField(field) {
  if (!field || typeof field.value !== 'string' || typeof field.evidence !== 'string'
    || !['found', 'unknown', 'needs-review'].includes(field.status)) {
    throw new Error('The resume review was not usable. Try again or edit your profile.')
  }
  return { value: field.value, evidence: field.evidence, status: field.status }
}

function reviewResponse(data) {
  const names = ['degree', 'major', 'school', 'graduationDate', 'workAuthorization']
  if (!data || typeof data.profileRevision !== 'number' || !Array.isArray(data.skills)) {
    throw new Error('The resume review was not usable. Try again or edit your profile.')
  }
  const review = {
    resumeUpdatedAt: data.resumeUpdatedAt,
    profileRevision: data.profileRevision,
    skills: data.skills.map(reviewField),
  }
  for (const name of names) review[name] = reviewField(data[name])
  return review
}

export async function getResumeReview() {
  const response = await fetch('/api/resume/review', { headers: { Accept: 'application/json' } })
  if (response.status === 401 || response.status === 404) return null
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data?.error || 'Resume review is unavailable. Try again or edit your profile.')
  return reviewResponse(data)
}

export async function startResumeReview() {
  const response = await fetch('/api/resume/review', {
    method: 'POST',
    headers: { Accept: 'application/json' },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw Object.assign(new Error(data?.error || 'Resume review is unavailable. Try again or edit your profile.'), {
      code: data?.code,
    })
  }
  return reviewResponse(data)
}

export function cancelResumeReview() {
  return post('/api/resume/review/cancel', {})
}

export function getApplications() {
  return request('/api/applications')
}


export function createApplication(jobId, stage = 'Saved', note = '') {
  return post('/api/applications', { jobId, stage, note })
}

export async function postApplicationUpdate(applicationId, change) {
  const response = await fetch(
    '/api/applications/' + encodeURIComponent(applicationId),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(change),
    }
  )

  const data = await response.json().catch(() => ({}))

  if (!response.ok) {
    throw new Error(data?.error || 'Could not update application')
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid application update response')
  }

  return data
}

export async function deleteApplication(applicationId) {
  const response = await fetch(
    '/api/applications/' + encodeURIComponent(applicationId),
    { method: 'DELETE' }
  )

  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data.error || 'Could not remove application')
  }
}


export function getDiscussions() {
  return request('/api/discussions')
}

export function getDiscussion(jobId) {
  return request('/api/discussions/' + encodeURIComponent(jobId))
}

export async function createDiscussionPost(jobId, input) {
  const saved = await post('/api/discussions/' + encodeURIComponent(jobId), input)
  if (!saved || saved.jobId !== jobId || typeof saved.id !== 'string' || typeof saved.body !== 'string') {
    throw new Error('Invalid discussion response')
  }
  return saved
}

async function changeDiscussionPost(post, options) {
  const response = await fetch(
    '/api/discussions/' + encodeURIComponent(post.jobId) + '/' + encodeURIComponent(post.id),
    options
  )

  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data?.error || 'Could not change your post. Please try again.')
  }

  return response
}

export async function updateDiscussionPost(post, change) {
  const response = await changeDiscussionPost(post, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(change),
  })
  const saved = await response.json().catch(() => null)

  if (saved?.id !== post.id || typeof saved.body !== 'string') {
    throw new Error('Invalid discussion response')
  }

  return saved
}

export async function deleteDiscussionPost(post) {
  await changeDiscussionPost(post, { method: 'DELETE' })
}

export async function getMatch(jobId, profile, { generate = false, signal } = {}) {
  const { id, revision } = profile
  let match
  try {
    match = await post('/api/matches/' + encodeURIComponent(jobId), { profile: { id, revision }, generate }, { signal })
  } catch (error) {
    if (error.status === 404 && error.code === 'MATCH_NOT_GENERATED') return null
    throw error
  }
  const strings = (items) => Array.isArray(items) && items.every((item) => typeof item === 'string')
  if (!match || match.jobId !== jobId || match.profileId !== profile.id || match.profileRevision !== profile.revision
    || typeof match.summary !== 'string' || (match.score !== null && (!Number.isFinite(match.score) || match.score < 0 || match.score > 100))
    || !['fitExplanation', 'missingSkills', 'keyQualifications'].every((field) => strings(match[field]))) {
    throw new Error('Invalid match response')
  }
  return match
}

async function post(path, body, { signal } = {}) {
  const response = await fetch(path, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw Object.assign(new Error(data?.error || 'Could not reach CareerHive. Please try again.'), {
      status: response.status, code: data?.code,
    })
  }
  return data
}

export function logIn(email, password) {
  return accountRequest('/api/login', { email, password })
}

export function signUp(account) {
  return accountRequest('/api/signup', account)
}

export function logOut() {
  return accountRequest('/api/logout', {})
}

export function requestPasswordReset(email) {
  return passwordRecoveryRequest('/api/forgot-password', { email })
}

export function resetPassword(input) {
  return passwordRecoveryRequest('/api/reset-password', input)
}

async function passwordRecoveryRequest(path, input) {
  const data = await post(path, input)
  if (data?.ok !== true) throw new Error('Could not complete password recovery. Please try again.')
}

async function accountRequest(path, body) {
  const data = await post(path, body)
  const profile = data?.profile
  if (!profile || typeof profile.id !== 'string' || typeof profile.name !== 'string'
    || typeof profile.email !== 'string' || !Number.isInteger(profile.revision)) {
    throw new Error('Invalid account profile response')
  }
  return profile
}
