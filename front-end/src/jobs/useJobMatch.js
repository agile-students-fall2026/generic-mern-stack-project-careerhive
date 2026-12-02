import { useEffect, useState } from 'react'

export function useJobMatch(jobId, { profile, status, message, matchFor }) {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState(null)

  useEffect(() => {
    if (!jobId || status !== 'ready') return
    const controller = new AbortController()
    let active = true
    Promise.resolve().then(() => matchFor(jobId, { signal: controller.signal })).then(
      (resource) => {
        if (active) setSettled({ jobId, profile, attempt, resource })
      },
      () => {
        if (active) setSettled({ jobId, profile, attempt, resource: { status: 'error', message: 'Match analysis could not be loaded.' } })
      },
    )
    return () => { active = false; controller.abort() }
  }, [jobId, profile, status, matchFor, attempt])

  // A new job, saved profile or retry hides the previous result before its request resolves.
  const current = settled?.jobId === jobId && settled.profile === profile && settled.attempt === attempt
  const resource = status === 'error'
    ? { status: 'error', message }
    : current ? settled.resource : { status: 'loading' }
  return { resource, retry: () => setAttempt((previous) => previous + 1) }
}

export function useJobMatches(jobs, { profile, status, matchFor }) {
  const [settled, setSettled] = useState(null)

  useEffect(() => {
    if (!jobs || status !== 'ready') return
    const controller = new AbortController()
    let active = true
    Promise.all(jobs.map(job => matchFor(job.id, { signal: controller.signal }).then(
      resource => [job.id, resource],
      () => [job.id, { status: 'error' }],
    ))).then(entries => {
      if (active) setSettled({ jobs, profile, matchFor, matches: new Map(entries) })
    })
    return () => { active = false; controller.abort() }
  }, [jobs, profile, status, matchFor])

  if (status === 'error') return undefined
  const current = settled?.jobs === jobs && settled.profile === profile && settled.matchFor === matchFor
  return current && status === 'ready' ? settled.matches : null
}
