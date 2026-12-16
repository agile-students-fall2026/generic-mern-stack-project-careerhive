import { connectDatabase, disconnectDatabase } from '../db.js'
import { previewGreenhouseJobs, upsertGreenhouseJobs } from '../greenhouse-import.js'

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const sample = args.includes('--sample')
if (new Set(args).size !== args.length || args.some(arg => !['--sample', '--apply'].includes(arg))) {
  console.error('Usage: npm run jobs:import-greenhouse -- [--sample] [--apply]')
  process.exitCode = 1
} else if (sample && apply && process.env.NODE_ENV !== 'test') {
  console.error('Applying the random sample requires a test database.')
  process.exitCode = 1
} else {
  try {
    const { jobs, missing, empty, unconfirmedPay } = await previewGreenhouseJobs(fetch, { sample })
    for (const job of jobs) console.log(job.id, job.title, job.location, job.applicationUrl)
    if (missing.length) console.log(`Missing approved posts (existing records kept): ${missing.join(', ')}.`)
    if (empty.length) console.log(`Posts without a description (existing records kept): ${empty.join(', ')}.`)
    if (unconfirmedPay.length) console.log(`Reviewed pay not found on the employer page (pay omitted): ${unconfirmedPay.join(', ')}.`)
    if (apply && jobs.length) {
      await connectDatabase()
      try {
        const { inserted, refreshed } = await upsertGreenhouseJobs(jobs)
        console.log(`Inserted ${inserted} and refreshed ${refreshed} Greenhouse jobs.`)
      } finally {
        await disconnectDatabase()
      }
    } else {
      console.log('No catalog changes written.')
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
