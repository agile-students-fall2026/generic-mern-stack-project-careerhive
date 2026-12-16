import { readFileSync } from 'node:fs'
import Job, { jobListingFields } from './models/Job.js'

export async function seedJobCatalog() {
  const jobs = JSON.parse(readFileSync(new URL('./data/jobs.json', import.meta.url)))
  const matches = JSON.parse(readFileSync(new URL('./data/matches.json', import.meta.url)))
  const matchByJob = new Map(matches.map(match => [match.jobId, match]))
  const jobIds = jobs.map(job => job.id)
  if (new Set(jobIds).size !== jobs.length || matches.length !== jobs.length ||
    jobIds.some(id => typeof id !== 'string' || !id.trim() || !matchByJob.has(id))) {
    throw new Error('Each sample job must have a unique ID and exactly one match input.')
  }

  await Job.createIndexes()
  for (const [catalogOrder, { id, ...listing }] of jobs.entries()) {
    const update = { $set: { ...listing, catalogOrder, match: matchByJob.get(id) } }
    const omittedFields = jobListingFields.filter(field => field !== 'id' && !Object.hasOwn(listing, field))
    if (omittedFields.length) update.$unset = Object.fromEntries(omittedFields.map(field => [field, 1]))
    await Job.updateOne({ id }, update, { upsert: true, runValidators: true })
  }
  await Job.updateMany({
    'source.provider': 'greenhouse',
    jobType: { $in: ['internship', 'entry-level'] },
    experienceLevel: { $exists: false },
  }, { $set: { experienceLevel: 'new-graduate' } })
  return jobs.length
}
