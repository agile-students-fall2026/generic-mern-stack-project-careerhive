import { useEffect, useRef, useState } from 'react'
import { getJob } from '../jobs/api.js'
import { useAppState } from '../data/useAppState.js'
import './Discussion.css'

const TOPICS = ['Interview', 'Assessment', 'Sponsorship', 'Update']

function timeAgo(date) {
  const days = Math.floor((Date.now() - new Date(date)) / 86400000)
  if (days < 1) return 'Today'
  if (days < 7) return `${days}d ago`
  return `${Math.floor(days / 7)}w ago`
}

// crypto.randomUUID only exists on HTTPS or localhost; the deployed site is plain HTTP.
function newRequestId() {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),
    (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function PostItem({ post, children }) {
  return (
    <li className="discussion-post">
      <p><strong>{post.anonymous ? 'Anonymous' : post.author}</strong> <span>{timeAgo(post.createdAt)}</span></p>
      <span className="discussion-tag">{post.topic}</span>
      <p>{post.body}</p>
      {children}
    </li>
  )
}

function OwnPost({ post }) {
  const { updatePost, removePost } = useAppState()
  const [mode, setMode] = useState(null)
  const [topic, setTopic] = useState(post.topic)
  const [body, setBody] = useState(post.body)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  function open(nextMode) {
    setTopic(post.topic)
    setBody(post.body)
    setError('')
    setMode(nextMode)
  }

  async function run(action) {
    setPending(true)
    setError('')

    try {
      await action()
      setMode(null)
    } catch (problem) {
      setError(problem.message)
    } finally {
      setPending(false)
    }
  }

  function handleSave() {
    if (!body.trim()) {
      setError('Please write something before saving.')
      return
    }

    run(() => updatePost(post, { topic, body: body.trim() }))
  }

  if (mode === 'edit') {
    return (
      <li className="discussion-form">
        <label htmlFor={`edit-topic-${post.id}`}>Topic</label>
        <select id={`edit-topic-${post.id}`} className="ui-field" value={topic} disabled={pending}
          onChange={(event) => setTopic(event.target.value)}>
          {TOPICS.map((name) => <option key={name}>{name}</option>)}
        </select>

        <label htmlFor={`edit-body-${post.id}`}>Your post</label>
        <textarea id={`edit-body-${post.id}`} className="ui-field" rows={4} value={body} disabled={pending} autoFocus
          onChange={(event) => { setBody(event.target.value); setError('') }} />
        {error && <p className="discussion-error" role="alert">{error}</p>}

        <div className="discussion-actions">
          <button type="button" className="ui-button ui-button-secondary" disabled={pending} onClick={() => setMode(null)}>Cancel</button>
          <button type="button" className="ui-button" disabled={pending} onClick={handleSave}>{pending ? 'Saving…' : 'Save'}</button>
        </div>
      </li>
    )
  }

  return (
    <PostItem post={post}>
      {mode === 'delete' ? (
        <div role="group" aria-label="Confirm delete">
          <p>Delete this post? This cannot be undone.</p>
          {error && <p className="discussion-error" role="alert">{error}</p>}
          <div className="discussion-actions">
            <button type="button" className="ui-button ui-button-secondary" disabled={pending} autoFocus onClick={() => setMode(null)}>Cancel</button>
            <button type="button" className="ui-button" disabled={pending} onClick={() => run(() => removePost(post))}>{pending ? 'Deleting…' : 'Yes, delete'}</button>
          </div>
        </div>
      ) : (
        <div className="discussion-own">
          <button type="button" onClick={() => open('edit')}>Edit</button>
          <button type="button" onClick={() => open('delete')}>Delete</button>
        </div>
      )}
    </PostItem>
  )
}

export default function Discussion({ jobId }) {
  const appState = useAppState()
  const [job, setJob] = useState(null)
  const [topic, setTopic] = useState('All')
  const [showForm, setShowForm] = useState(false)
  const [newTopic, setNewTopic] = useState('Interview')
  const [body, setBody] = useState('')
  const [anonymous, setAnonymous] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const posting = useRef(false)
  const pendingRequest = useRef(null)

  useEffect(() => {
    getJob(jobId).then(setJob, () => setJob(null))
  }, [jobId])

  const jobPosts = appState.posts.filter((post) => post.jobId === jobId)
  const shown = topic === 'All' ? jobPosts : jobPosts.filter((post) => post.topic === topic)

  function closeForm() {
    pendingRequest.current = null
    setShowForm(false)
    setNewTopic('Interview')
    setBody('')
    setAnonymous(false)
    setError('')
  }

  
  async function handlePost() {
    if (posting.current) return

    if (!body.trim()) {
      setError('Please write something before posting.')
      return
    }

    const input = {
      topic: newTopic,
      body: body.trim(),
      anonymous,
    }

    const signature = JSON.stringify([
      appState.profile?.id,
      jobId,
      input,
    ])

    if (pendingRequest.current?.signature !== signature) {
      pendingRequest.current = {
        signature,
        requestId: newRequestId(),
      }
    }

    posting.current = true
    setSubmitting(true)
    setError('')

    try {
      await appState.addPost(jobId, {
        ...input,
        requestId: pendingRequest.current.requestId,
      })

      setTopic('All')
      closeForm()

    } catch (problem) {
      setError(problem.message)

    } finally {
      posting.current = false
      setSubmitting(false)
    }
  }


  return (
    <section className="discussion">
      <a className="job-back" href={`#/jobs/${jobId}`}>Back to job</a>
      <h1>Discussion</h1>
      {job && <p>{job.title} | {job.company}</p>}

      <div className="discussion-topics">
        {['All', ...TOPICS].map((name) => (
          <button key={name} type="button" aria-pressed={topic === name} onClick={() => setTopic(name)}>
            {name}
          </button>
        ))}
      </div>

      <button 
        type="button" 
        className="ui-button discussion-new"
        onClick={() => {
          setNewTopic(topic === 'All' ? 'Interview' : topic)
          setShowForm(true)
        }}
      >
        New Post
      </button>

      {showForm && (
        <section className="discussion-form" aria-labelledby="new-post-title">
          <h2 id="new-post-title">New Post</h2>

          <label htmlFor="new-post-topic">Topic</label>
          <select id="new-post-topic" className="ui-field" value={newTopic} disabled={submitting} onChange={(event) => setNewTopic(event.target.value)}>
            {TOPICS.map((name) => <option key={name}>{name}</option>)}
          </select>

          <label htmlFor="new-post-body">Your post</label>
          <textarea id="new-post-body" className="ui-field" rows={4} value={body} disabled={submitting}
            placeholder="Share interview timelines, assessments, or sponsorship info..."
            onChange={(event) => { setBody(event.target.value); setError('') }} />
          {error && <p className="discussion-error" role="alert">{error}</p>}

          <label>
            <input type="checkbox" checked={anonymous} disabled={submitting} onChange={(event) => setAnonymous(event.target.checked)} />
            {' '}Post anonymously
          </label>

          <div className="discussion-actions">
            <button type="button" className="ui-button ui-button-secondary" disabled={submitting} onClick={closeForm}>Cancel</button>
            <button type="button" className="ui-button" disabled={submitting} onClick={handlePost}>{submitting ? 'Posting…' : 'Post'}</button>
          </div>
        </section>
      )}

      {shown.length === 0 ? (
        <p>{jobPosts.length === 0 ? 'No posts yet.' : `No ${topic} posts yet.`}</p>
      ) : (
        <ul className="discussion-list">
          {shown.map((post) => post.mine
            ? <OwnPost key={post.id} post={post} />
            : <PostItem key={post.id} post={post} />)}
        </ul>
      )}
    </section>
  )
}
