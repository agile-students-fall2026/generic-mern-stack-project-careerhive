
import { useEffect, useId, useRef, useState } from 'react'
import { getJobLoginHref } from '../jobs/routes.js'
import { formatExperienceLevel, getExperienceLevel, formatJobDate, formatJobLocation, formatSponsorship, getApplicationHref } from '../jobs/formatters.js'
import JobMatch from './JobMatch.jsx'
import './JobDetails.css'
import { PostItem } from './Discussion.jsx'

const descriptionPreviewLimit = 650

function DescriptionParagraphs({ paragraphs }) {
  return paragraphs.map((paragraph, index) => (
    <p className="job-description-paragraph" key={index}>{paragraph}</p>
  ))
}

function JobDescription({ paragraphs = [], imported }) {
  if (!paragraphs?.length) return <p>A description is not available for this listing.</p>
  if (!imported) return <DescriptionParagraphs paragraphs={paragraphs} />

  const text = paragraphs.join('\n\n')
  if (text.length <= descriptionPreviewLimit) return <DescriptionParagraphs paragraphs={paragraphs} />

  const paragraphEnd = text.lastIndexOf('\n\n', descriptionPreviewLimit)
  const wordEnd = text.lastIndexOf(' ', descriptionPreviewLimit)
  const split = [paragraphEnd, wordEnd].find(index => index >= descriptionPreviewLimit / 2) ?? descriptionPreviewLimit
  const end = text.codePointAt(split - 1) > 0xffff ? split + 1 : split

  return <ExpandableDescription
    preview={text.slice(0, end).trimEnd().split('\n\n')}
    remainder={text.slice(end).trimStart().split('\n\n')}
  />
}

function ExpandableDescription({ preview, remainder }) {
  const [expanded, setExpanded] = useState(false)
  const remainderId = useId()
  const remainderRef = useRef(null)
  const buttonRef = useRef(null)
  const focusAfterToggle = useRef(false)

  useEffect(() => {
    if (!focusAfterToggle.current) return
    focusAfterToggle.current = false
    const target = expanded ? remainderRef.current : buttonRef.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: expanded ? 'start' : 'nearest' })
  }, [expanded])

  return (
    <>
      <DescriptionParagraphs paragraphs={preview} />
      <div id={remainderId} ref={remainderRef} hidden={!expanded} tabIndex={-1}>
        <DescriptionParagraphs paragraphs={remainder} />
      </div>
      <button
        type="button"
        ref={buttonRef}
        className="job-text-action"
        aria-controls={remainderId}
        aria-expanded={expanded}
        onClick={() => {
          focusAfterToggle.current = true
          setExpanded(!expanded)
        }}
      >
        {expanded ? 'Show less' : 'Show full description'}
      </button>
    </>
  )
}

export default function JobDetails({
  signedOut = false, initialDraft, onSignInAgain,
  job, application, status = 'ready', onRetry, onSaveToTracker, onOpenAnalysis, onOpenDiscussion,
  matchResource, matchNote, onMatchRetry, onMatchGenerate, onCompleteProfile, recentPosts = [],
}) {
  // Issue #66: Save to Tracker form state
  const [showSaveForm, setShowSaveForm] = useState(Boolean(initialDraft))
  const [saveStage, setSaveStage] = useState(initialDraft?.stage ?? 'Saved')
  const [saveNote, setSaveNote] = useState(initialDraft?.note ?? '')
  const [saveResult, setSaveResult] = useState(null)
  const [savePending, setSavePending] = useState(false)
  const signInButton = useRef(null)

  useEffect(() => {
    if (saveResult?.signInRequired) signInButton.current?.focus()
  }, [saveResult])

  async function handleSave() {
    if (!onSaveToTracker || savePending) return

    setSavePending(true)

    try {
      const result = await onSaveToTracker({
        stage: saveStage,
        note: saveNote,
      })

      setSaveResult(result ?? {
        ok: false,
        message: 'Unable to save this job.',
      })

      if (result?.ok) {
        setShowSaveForm(false)
        setSaveStage('Saved')
        setSaveNote('')
      }
    } catch (error) {
      setSaveResult({
        ok: false,
        message: error instanceof Error
          ? error.message
          : 'Unable to save this job.',
      })
    } finally {
      setSavePending(false)
    }
  }

  function handleCancelSave() {
    if (savePending) return
    setShowSaveForm(false)
    setSaveStage('Saved')
    setSaveNote('')
    setSaveResult(null)
  }

  const backLink = <a className="job-back" href="#/jobs">Back to jobs</a>

  if (status === 'loading') {
    return <section className="job-details">{backLink}<p role="status">Loading job…</p></section>
  }

  if (status === 'error') {
    return (
      <section className="job-details">
        {backLink}
        <div className="browse-state" role="alert">
          <h1>We couldn’t load this job</h1>
          <p>Please try again in a moment.</p>
          {onRetry && <button type="button" onClick={onRetry}>Try again</button>}
        </div>
      </section>
    )
  }

  if (!job) {
    return <section className="job-details">{backLink}<h1>Job not found</h1><p>This listing is no longer available.</p></section>
  }

  const applicationHref = getApplicationHref(job.applicationUrl)
  const imported = job.source?.provider === 'greenhouse'
  const postedAt = formatJobDate(job.postedAt)
  const deadline = formatJobDate(job.deadline)
  const lastCheckedAt = formatJobDate(job.source?.lastCheckedAt)
  const applyLink = applicationHref ? (
    <a href={applicationHref} target="_blank" rel="noopener noreferrer">
      {imported ? 'View full listing and apply' : 'Apply on Company Site'}
    </a>
  ) : <p>Application link unavailable</p>
  const experience = formatExperienceLevel(getExperienceLevel(job))
  const trackerHref = application ? `#/tracker?application=${encodeURIComponent(application.id)}` : null
  const actionsUnavailable = (!application && !onSaveToTracker) || (!matchResource && !onOpenAnalysis) || !onOpenDiscussion

  return (
    <section className="job-details" aria-labelledby="job-title">
      {backLink}

      <header className="job-detail-heading">
        {job.logoUrl && <img src={job.logoUrl} alt="" width="56" height="56" />}
        <div>
          <h1 id="job-title">{job.title}</h1>
          <p className="job-company">{job.company}</p>
          <p className="job-location">{imported && (!job.workArrangement || job.workArrangement === 'unknown')
            ? job.location : formatJobLocation(job)}</p>
        </div>
      </header>

      <dl className="job-metadata">
        {experience && <div><dt>Experience level</dt><dd>{experience}</dd></div>}
        {imported && <div><dt>Source</dt><dd>Greenhouse</dd></div>}
        {imported && lastCheckedAt && (
          <div><dt>Last checked</dt><dd>{lastCheckedAt}</dd></div>
        )}
        {(!imported || postedAt) && <div><dt>Posted</dt><dd>{postedAt ?? 'Not listed'}</dd></div>}
        {(!imported || deadline) && <div><dt>Deadline</dt><dd>{deadline ?? 'Not listed'}</dd></div>}
        {(!imported || job.pay) && <div><dt>Pay</dt><dd>{job.pay || 'Not listed'}</dd></div>}
        {imported && job.workAuthorization && (
          <div className="job-metadata-authorization">
            <dt>Work authorization · employer wording</dt><dd><q>{job.workAuthorization}</q></dd>
          </div>
        )}
        {!imported && (
          <div><dt>Work authorization</dt><dd>{job.workAuthorization || formatSponsorship(job.sponsorsVisa)}</dd></div>
        )}
      </dl>

      <div className="job-actions">
        {imported && applyLink}
        {signedOut && !showSaveForm ? (
          <a href={getJobLoginHref(job.id)}>Sign in to save</a>
        ) : application ? (
          <a href={trackerHref}>In Tracker: {application.stage}</a>
        ) : <button
          type="button"
          onClick={() => {
            setShowSaveForm(true)
            setSaveResult(null)
          }}
          disabled={!onSaveToTracker || showSaveForm}
          aria-describedby={actionsUnavailable ? 'job-action-availability' : undefined}
        >
          Save to Tracker
        </button>}

        {!imported && applyLink}
      </div>

      {/* Issue #66: Choose stage and note before saving */}
      {showSaveForm && !application && (
        <section className="job-content" aria-labelledby="save-tracker-title">
          <h2 id="save-tracker-title">Save to Tracker</h2>

          <label htmlFor="save-tracker-stage">Application Stage</label>
          <select
            id="save-tracker-stage"
            className="ui-field"
            value={saveStage}
            onChange={(event) => setSaveStage(event.target.value)}
          >
            <option value="Saved">Saved</option>
            <option value="Preparing">Preparing</option>
            <option value="Applied">Applied</option>
            <option value="Interview">Interview</option>
            <option value="Rejected">Rejected</option>
            <option value="Offer">Offer</option>
          </select>

          <label htmlFor="save-tracker-note">Optional Note</label>
          <textarea
            id="save-tracker-note"
            className="ui-field"
            value={saveNote}
            onChange={(event) => setSaveNote(event.target.value)}
            placeholder="Add a note about this application"
            rows={4}
          />

          <div className="job-actions">
            {saveResult?.signInRequired ? (
              <button type="button" ref={signInButton} aria-describedby="save-tracker-message"
                onClick={() => onSignInAgain({ stage: saveStage, note: saveNote })}>
                Sign in to save
              </button>
            ) : (
              <button type="button" onClick={handleSave} disabled={savePending}>Save</button>
            )}

            <button type="button" onClick={handleCancelSave}>
              Cancel
            </button>
          </div>
        </section>
      )}

      {/* Issue #66: Save result and Tracker navigation */}
      {saveResult && (
        <div role="status">
          <p id="save-tracker-message">{saveResult.signInRequired
            ? 'Please sign in again to save this job.' : saveResult.message}</p>

          {saveResult.ok && (
            <a href={trackerHref ?? '#/tracker'}>View Tracker</a>
          )}
        </div>
      )}

      {actionsUnavailable && (
        <p className="job-action-note" id="job-action-availability">
          Some actions aren’t available yet. Unavailable actions are disabled.
        </p>
      )}

      {matchResource ? (
        <JobMatch
          job={job}
          resource={matchResource}
          note={matchNote}
          onRetry={onMatchRetry}
          onGenerate={onMatchGenerate}
          onCompleteProfile={onCompleteProfile}
        />
      ) : (
        <section className="job-match-section" aria-labelledby="job-match-title">
          <div className="job-section-heading">
            <h2 id="job-match-title">AI Match</h2>
            <span className="job-match">
              {job.matchScore == null ? 'Match not available' : `${job.matchScore}% match`}
            </span>
          </div>

          <p>{job.matchSummary || 'A match summary is not available for this listing.'}</p>

          <button
            type="button"
            className="job-text-action"
            onClick={onOpenAnalysis}
            disabled={!onOpenAnalysis}
          >
            See full analysis
          </button>
        </section>
      )}

      <section className="job-content" aria-labelledby="job-description-title">
        <h2 id="job-description-title">{imported ? 'Job description' : 'About the Role'}</h2>
        <JobDescription key={job.id} paragraphs={job.description} imported={imported} />
      </section>

      {!imported && (
        <section className="job-content" aria-labelledby="job-requirements-title">
          <h2 id="job-requirements-title">Requirements</h2>
          {job.requirements?.length
            ? <ul>{job.requirements.map((requirement, index) => <li key={index}>{requirement}</li>)}</ul>
            : <p>Requirements are not listed.</p>}
        </section>
      )}

      <section className="job-content" aria-labelledby="job-discussion-title">
        <h2 id="job-discussion-title">Discussion</h2>
        <p>Compare interview timelines and application experiences with other applicants.</p>
        {recentPosts.length > 0
          ? <ul className="discussion-list">{recentPosts.map((post) => <PostItem key={post.id} post={post} />)}</ul>
          : <p>No posts yet.</p>}

        <button
          type="button"
          className="job-text-action"
          onClick={onOpenDiscussion}
          disabled={!onOpenDiscussion}
        >
          View discussion
        </button>
      </section>
    </section>
  )
}
