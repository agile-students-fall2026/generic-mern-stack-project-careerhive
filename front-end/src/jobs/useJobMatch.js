import { useEffect, useRef, useState } from 'react'

export function useJobMatch(jobId, { profile, status, message, matchFor }) {
  const [settled, setSettled] = useState(null)
  const run = useRef(null)

  useEffect(() => {
    if (!jobId || status !== 'ready') return
    let controller
    let lastGenerated = false
    let basicMatch
    function load(generate = lastGenerated, showLoading = true) {
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      lastGenerated = generate
      const update = resource => {
        if (!signal.aborted) setSettled({ jobId, profile, resource })
      }
      if (showLoading) update({ status: 'loading', data: basicMatch })
      Promise.resolve().then(() => {
        if (!signal.aborted) return matchFor(jobId, { signal, generate })
      }).then(resource => {
        if (signal.aborted) return
        if (resource?.data?.source === 'skills') basicMatch = resource.data
        update(resource)
      }, error => update({
        status: 'error',
        data: basicMatch,
        message: error.status ? error.message : 'Match analysis could not be loaded.',
      }))
    }
    run.current = load
    load(false, false)
    return () => {
      run.current = null
      controller.abort()
    }
  }, [jobId, profile, status, matchFor])

  // A new job or saved profile hides the previous result before its request resolves.
  const current = settled?.jobId === jobId && settled.profile === profile && status === 'ready'
  const resource = status === 'error'
    ? { status: 'error', message }
    : current ? settled.resource : { status: 'loading' }
  return { resource, retry: () => run.current?.(), generate: () => run.current?.(true) }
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
