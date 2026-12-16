
import { useEffect, useState } from 'react'
import { getJob, getJobs } from './jobs/api.js'
import { getJobHref, getJobLoginHref, parseJobRoute } from './jobs/routes.js'
import { DEFAULT_FILTERS } from './jobs/browse.js'
import BrowseJobs from './pages/BrowseJobs.jsx'
import JobDetails from './pages/JobDetails.jsx'
import { useAppState } from './data/useAppState.js'
import EditProfile from './pages/EditProfile.jsx'
import MyProfile from './pages/MyProfile.jsx'
import Tracker from './pages/Tracker.jsx'
import Welcome from './pages/Welcome.jsx'
import SignUp from './pages/SignUp.jsx'
import LogIn from './pages/LogIn.jsx'
import PasswordRecovery from './pages/PasswordRecovery.jsx'
import Menu from './components/Menu.jsx'
import AuthorizationNote from './components/AuthorizationNote.jsx'
import { useJobMatch, useJobMatches } from './jobs/useJobMatch.js'
import ProfileSetup from './pages/ProfileSetup.jsx'
import Home from './pages/Home.jsx'
import Deadlines from './pages/Deadlines.jsx'
import Discussion from './pages/Discussion.jsx'

function JobDetailsRoute({ jobId, appState, sessionExpired, ...props }) {
  const match = useJobMatch(jobId, appState)
  const ready = appState.status === 'ready'
  return <JobDetails {...props}
    signedOut={ready && (!appState.profile?.email || sessionExpired)}
    matchResource={match.resource}
    matchNote={<AuthorizationNote profile={appState.profile} />}
    onMatchRetry={ready ? match.retry : undefined}
    onMatchGenerate={ready ? match.generate : undefined}
  />
}

function BrowseRoute({ jobs, status, appState, ...props }) {
  const matches = useJobMatches(status === 'ready' ? jobs : null, appState)
  return <BrowseJobs {...props} jobs={jobs} status={status} profile={appState.profile} matches={matches} />
}

function App() {
  const [hash, setHash] = useState(() => window.location.hash)
  const [saveDraft, setSaveDraft] = useState(null)
  const [expiredProfileId, setExpiredProfileId] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [resources, setResources] = useState({ browse: null, details: null })
  const [browseFilters, setBrowseFilters] = useState(DEFAULT_FILTERS)
  const appState = useAppState()
  const path = hash.replace(/^#/, '') || '/'
  const [browseQuery, setBrowseQuery] = useState('')
  const [browseSort, setBrowseSort] = useState('best-match')
  const route = parseJobRoute(hash)
  const discussionMatch = path.match(/^\/jobs\/([^/]+)\/discussion$/)
  const requestKey = `${route.kind}:${route.id ?? ''}`
  const resource = resources[route.kind]
  const current = resource?.key === requestKey ? resource : { status: 'loading', data: null }
  const browseLoaded = route.kind === 'browse' && current.status === 'ready'

  useEffect(() => {

    function updateRoute() {
      const nextHash = window.location.hash
      setHash(nextHash)
      // Keep a draft only for one trip to login and back to this listing.
      setSaveDraft(draft => {
        if (!draft) return null
        const destination = draft.authenticated ? getJobHref(draft.jobId) : getJobLoginHref(draft.jobId)
        return nextHash === destination ? draft : null
      })
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', updateRoute)
    return () => window.removeEventListener('hashchange', updateRoute)
  }, [])

  useEffect(() => {
    if (route.kind === 'unknown' || browseLoaded) return
    const controller = new AbortController()
    let active = true
    const request = route.kind === 'details'
      ? getJob(route.id, { signal: controller.signal })
      : getJobs({ signal: controller.signal })
    request.then((data) => {
      if (active) {
        setResources((previous) => ({
          ...previous, [route.kind]: { key: requestKey, status: 'ready', data },
        }))
      }
    }, () => {
      if (active) {
        setResources((previous) => ({
          ...previous, [route.kind]: { key: requestKey, status: 'error', data: null },
        }))
      }
    })
    return () => { active = false; controller.abort() }
  }, [requestKey, route.kind, route.id, attempt, browseLoaded])

  function retry() {
    setResources((previous) => ({ ...previous, [route.kind]: null }))
    setAttempt((value) => value + 1)
  }

  // Issue #66: Save a job from Job Details to Tracker
  async function saveCurrentJobToTracker({ stage, note }) {
    if (appState.status !== 'ready' || !appState.addApplication) {
      return {
        ok: false,
        message: 'Tracker is currently unavailable.',
      }
    }

    if (route.kind !== 'details' || current.status !== 'ready' || !current.data?.id) {
      return {
        ok: false,
        message: 'Job information is unavailable.',
      }
    }

    try {
      const saved = await appState.addApplication(
        current.data.id,
        stage,
        note
      )

      return saved
        ? { ok: true, message: 'Job saved to Tracker.' }
        : { ok: false, message: 'This job is already in your Tracker.' }
    } catch (error) {
      if (error?.status === 401) setExpiredProfileId(appState.profile.id)
      return {
        ok: false,
        signInRequired: error?.status === 401,
        message: error instanceof Error
          ? error.message
          : 'Unable to save this job.',
      }
    }
  }

  async function logOut() {
    setLogoutError('')
    try {
      await appState.resetAll()
    } catch (error) {
      setLogoutError(error.message)
      return
    }
    setMenuOpen(false)
    setResources({ browse: null, details: null })
    setBrowseFilters(DEFAULT_FILTERS)
    setBrowseQuery('')
    setBrowseSort('best-match')
    setAttempt(0)
    setHash('#/welcome')
    window.location.hash = '#/welcome'
  }

  const signedOutScreens = {
    '/welcome': <Welcome />,

    '/signup': <SignUp />,
    '/forgot-password': <PasswordRecovery key="request" />,
  }
  const queryStart = path.indexOf('?')
  const screen = queryStart === -1 ? path : path.slice(0, queryStart)
  if (screen === '/login') {
    const jobId = queryStart === -1 ? null : new URLSearchParams(path.slice(queryStart + 1)).get('jobId')
    return (
      <main className="app">
        <LogIn key={path} jobHref={jobId ? getJobHref(jobId) : null}
          onSuccess={() => {
            setExpiredProfileId(null)
            setSaveDraft(draft => draft && { ...draft, authenticated: true })
          }} />
      </main>
    )
  }
  if (screen === '/reset-password') {
    const token = queryStart === -1 ? null : new URLSearchParams(path.slice(queryStart + 1)).get('token')
    return <main className="app"><PasswordRecovery key={path} reset token={token} /></main>
  }
  if (signedOutScreens[path]) {
    return <main className="app">{signedOutScreens[path]}</main>
  }

  return (
    <main className="app">
      <header className="app-header">
        <button type="button" className="ui-button ui-button-secondary" onClick={() => setMenuOpen(true)}>Menu</button>
        <a href="#/home" aria-label="CareerHive — Home">CareerHive</a>
      </header>
      {menuOpen && <Menu onClose={() => setMenuOpen(false)} onLogOut={logOut} logoutError={logoutError} />}
      <p className="demo-notice">Sample listings link to example pages.</p>
      {path === '/profile-setup' ? (
        <ProfileSetup />
      ) : path === '/home' ? (
        <Home />
      ) : path === '/profile' ? (
        <MyProfile />
      ) : path === '/profile/edit' ? (
        <EditProfile />
      ) : path === '/tracker' || path.startsWith('/tracker?') ? (
        <Tracker key={path}
          initialStage={new URLSearchParams(path.split('?')[1] || '').get('stage')}
          initialApplicationId={new URLSearchParams(path.split('?')[1] || '').get('application')} />
      ) : path === '/deadlines' ? (
        <Deadlines />
      ) : discussionMatch ? (
        <Discussion key={discussionMatch[1]} jobId={discussionMatch[1]} />
      ) : route.kind === 'browse' ? (
        <BrowseRoute jobs={current.data ?? []} status={current.status} appState={appState} onRetry={retry} getJobHref={getJobHref}
          filters={browseFilters} onFiltersChange={setBrowseFilters}
          query={browseQuery} onQueryChange={setBrowseQuery} sort={browseSort} onSortChange={setBrowseSort} />
      ) : route.kind === 'details' ? (
        <JobDetailsRoute key={route.id} jobId={route.id} appState={appState} job={current.data} status={current.status} onRetry={retry}
          sessionExpired={expiredProfileId === appState.profile?.id}
          initialDraft={saveDraft?.authenticated && saveDraft.jobId === route.id && saveDraft.profileId === appState.profile?.id
            ? saveDraft : null}
          onSignInAgain={draft => {
            setSaveDraft({ ...draft, jobId: route.id, profileId: appState.profile.id })
            window.location.hash = getJobLoginHref(route.id)
          }}
          application={appState.applications.find((application) => application.jobId === route.id)}
          onSaveToTracker={
            appState.status === 'ready' && current.status === 'ready'
              ? saveCurrentJobToTracker
              : undefined
          }
          onCompleteProfile={() => { window.location.hash = '#/profile/edit' }}
          recentPosts={appState.posts.filter((post) => post.jobId === route.id).slice(0, 2)}
          onOpenDiscussion={() => { window.location.hash = `#/jobs/${route.id}/discussion` }} />
      ) : (
        <section className="browse-state"><h1>Page not found</h1><a href="#/jobs">Back to jobs</a></section>
      )}
    </main>
  )
}

export default App
