import { useCallback, useEffect, useRef, useState } from 'react'
import { AppStateContext } from './useAppState.js'

import {
  getApplications,
  createApplication,
  postApplicationUpdate,
  deleteApplication,
  getDiscussions,
  createDiscussionPost,
  updateDiscussionPost,
  deleteDiscussionPost,
  getMatch,
  getProfile,
  logIn as postLogIn,
  signUp as postSignUp,
  logOut as postLogOut,
  saveProfile as postProfile,
} from './api.js'

function AppState(props) {
  const [status, setStatus] = useState('loading')
  const [message, setMessage] = useState('')
  const [profile, setProfile] = useState(null)
  const [applications, setApplications] = useState([])
  const applicationWriteQueues = useRef(new Map())
  const [posts, setPosts] = useState([])
  const profileVersion = useRef(0)
  const profileSaving = useRef(false)
  const accountQueue = useRef(Promise.resolve())
  const accountChanging = useRef(false)


  useEffect(() => {
    let active = true
    const version = profileVersion.current
    Promise.all([getProfile(), getApplications(), getDiscussions()])
      .then(([profile, applications, posts]) => {
        if (!active) return
        if (!profile || !Array.isArray(applications) || !Array.isArray(posts)) {
          throw new Error('Required CareerHive data is missing')
        }

        if (version !== profileVersion.current) return
        setPosts(posts)
        setProfile(profile)
        setApplications(applications)
        setStatus('ready')
      })
      .catch(() => {
        if (!active || version !== profileVersion.current) return
        setStatus('error')
        setMessage('Could not load CareerHive data. Reload the page to try again.')
      })
    return () => { active = false }
  }, [])

  async function saveProfile(nextProfile) {

    if (accountChanging.current) {
      throw new Error('Your account is changing. Please try again.')
    }

    if (profileSaving.current) throw new Error('Your profile is already saving. Please wait and try again.')
    profileSaving.current = true
    const version = profileVersion.current
    try {
      const saved = await postProfile(nextProfile)
      if (version !== profileVersion.current) throw new Error('Your account changed. Please try again.')
      setProfile(saved)
    } finally {
      profileSaving.current = false
    }
  }

  function changeAccount(action) {
    const next = accountQueue.current.catch(() => {}).then(async () => {
      accountChanging.current = true

      try {
        const saved = await action()

        profileVersion.current++
        applicationWriteQueues.current.clear()

        setApplications([])
        setPosts(previous => previous.map(post => ({ ...post, mine: false })))
        setProfile(saved)
        setMessage('')
        setStatus('loading')

        try {
          // The server marks which posts belong to this account, so load them again.
          const [savedApplications, savedPosts] = await Promise.all([
            saved.email ? getApplications() : [],
            getDiscussions().catch(() => null),
          ])
          if (Array.isArray(savedPosts)) setPosts(savedPosts)
          if (!Array.isArray(savedApplications)) throw new Error('Tracker data is missing')
          setApplications(savedApplications)
          setStatus('ready')
        } catch {
          setStatus('error')
          setMessage('Could not load your Tracker. Reload the page to try again.')
        }
      } finally {
        accountChanging.current = false
      }
    })

    accountQueue.current = next
    return next
  }

  function enqueueApplicationWrite(applicationId, task) {
    if (accountChanging.current) {
      return Promise.reject(
        new Error('Your account is changing. Please try again.')
      )
    }

    const version = profileVersion.current
    const queues = applicationWriteQueues.current
    const previous = queues.get(applicationId) ?? Promise.resolve()

    const next = previous.catch(() => {}).then(() => {
      if (accountChanging.current || version !== profileVersion.current) {
        throw new Error('Your account changed. Please try again.')
      }

      return task(version)
    })

    queues.set(applicationId, next)

    const cleanup = () => {
      if (queues.get(applicationId) === next) {
        queues.delete(applicationId)
      }
    }

    next.then(cleanup, cleanup)

    return next
  }

  function updateApplication(applicationId, change) {
    return enqueueApplicationWrite(applicationId, async (version) => {
      const updated = await postApplicationUpdate(applicationId, change)

      if (version !== profileVersion.current) {
        throw new Error('Your account changed. Please try again.')
      }

      setApplications((previous) =>
        previous.map((application) =>
          application.id === applicationId ? updated : application
        )
      )

      return updated
    })
  }


  function removeApplication(applicationId) {
    return enqueueApplicationWrite(applicationId, async (version) => {
      await deleteApplication(applicationId)

      if (version !== profileVersion.current) {
        throw new Error('Your account changed. Please try again.')
      }

      setApplications((previous) =>
        previous.filter((application) => application.id !== applicationId)
      )
    })
  }



  async function addApplication(jobId, stage = 'Saved', note = '') {
    if (accountChanging.current) {
      throw new Error('Your account is changing. Please try again.')
    }

    const version = profileVersion.current
    if (status !== 'ready' || !jobId) {
      throw new Error('Tracker is currently unavailable.')
    }

    const alreadySaved = applications.some(
      (application) => application.jobId === jobId
    )

    if (alreadySaved) {
      return false
    }

    const saved = await createApplication(jobId, stage, note.trim())

    if (version !== profileVersion.current) {
      throw new Error('Your account changed. Please try again.')
    }

    setApplications((previous) => {
      if (previous.some(
        (application) => application.jobId === saved.jobId
      )) {
        return previous
      }

      return [saved, ...previous]
    })

    return true
  }

  async function addPost(jobId, post) {
    if (accountChanging.current) {
      throw new Error('Your account is changing. Please try again.')
    }

    const version = profileVersion.current
    const saved = await createDiscussionPost(jobId, post)

    if (version !== profileVersion.current) {
      throw new Error('Your account changed. Please try again.')
    }

    setPosts(previous =>
      previous.some(item => item.id === saved.id)
        ? previous
        : [saved, ...previous]
    )
  }

  async function changePost(request, apply) {
    if (accountChanging.current) {
      throw new Error('Your account is changing. Please try again.')
    }

    const version = profileVersion.current
    const result = await request()

    if (version !== profileVersion.current) {
      throw new Error('Your account changed. Please try again.')
    }

    setPosts(previous => apply(previous, result))
  }

  function updatePost(post, change) {
    return changePost(
      () => updateDiscussionPost(post, change),
      (previous, saved) => previous.map(item => item.id === saved.id ? saved : item)
    )
  }

  function removePost(post) {
    return changePost(
      () => deleteDiscussionPost(post),
      previous => previous.filter(item => item.id !== post.id)
    )
  }

  async function resetAll() {
    await changeAccount(postLogOut)
  }

  const matchFor = useCallback(async (jobId, options) => {
    if (!profile || !profile.major?.trim() || !profile.graduationDate?.trim()
      || !profile.workAuthorization?.trim() || !profile.skills?.some((skill) => skill.trim())) {
      return { status: 'incomplete-profile' }
    }
    const version = profileVersion.current

    const match = await getMatch(jobId, profile, options)

    if (version !== profileVersion.current) {
      throw new Error('Your account changed. Please try again.')
    }

    return match ? { status: 'ready', data: match } : { status: 'not-generated' }
  }, [profile])

  const value = {
    status,
    message,
    profile,
    applications,
    posts,
    saveProfile,
    logIn: (email, password) => changeAccount(() => postLogIn(email, password)),
    signUp: account => changeAccount(() => postSignUp(account)),
    updateApplication,
    addApplication,
    addPost,
    updatePost,
    removePost,
    resetAll,
    matchFor,
    removeApplication,
  }

  return (
    <AppStateContext.Provider value={value}>
      {props.children}
    </AppStateContext.Provider>
  )
}


export default AppState
