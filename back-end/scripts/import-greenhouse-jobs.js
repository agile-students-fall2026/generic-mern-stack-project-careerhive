import { connectDatabase, disconnectDatabase } from '../db.js'
import { previewGreenhouseJobs, reviewedGreenhouseSnapshot, upsertGreenhouseJobs } from '../greenhouse-import.js'

async function applyJobs(jobs) {
  if (!jobs.length) {
    console.log('No catalog changes written.')
    return
  }
  await connectDatabase()
  try {
    const { inserted, refreshed } = await upsertGreenhouseJobs(jobs)
    console.log(`Inserted ${inserted} and refreshed ${refreshed} Greenhouse jobs.`)
  } finally {
    await disconnectDatabase()
  }
}

async function readSnapshot() {
  const chunks = []
  let bytes = 0
  for await (const chunk of process.stdin) {
    bytes += chunk.length
    if (bytes > 2 * 1024 * 1024) throw new Error('The Greenhouse snapshot exceeds 2 MiB.')
    chunks.push(chunk)
  }
  return reviewedGreenhouseSnapshot(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

function logPreview({ jobs, missing, empty, unconfirmedPay }, report) {
  for (const job of jobs) report(job.id, job.title, job.location, job.applicationUrl)
  if (missing.length) report(`Missing approved posts (existing records kept): ${missing.join(', ')}.`)
  if (empty.length) report(`Posts without a description (existing records kept): ${empty.join(', ')}.`)
  if (unconfirmedPay.length) report(`Reviewed pay not found on the employer page (pay omitted): ${unconfirmedPay.join(', ')}.`)
}

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const sample = args.includes('--sample')
const exportSnapshot = args.includes('--export')
const applySnapshot = args.includes('--apply-snapshot')
const flags = ['--sample', '--apply', '--export', '--apply-snapshot']
if (new Set(args).size !== args.length || args.some(arg => !flags.includes(arg)) ||
    ((exportSnapshot || applySnapshot) && args.length !== 1)) {
  console.error('Usage: npm run jobs:import-greenhouse -- [--sample] [--apply] | --export | --apply-snapshot')
  process.exitCode = 1
} else if (sample && apply && process.env.NODE_ENV !== 'test') {
  console.error('Applying the random sample requires a test database.')
  process.exitCode = 1
} else {
  try {
    if (applySnapshot) {
      await applyJobs(await readSnapshot())
    } else {
      const result = await previewGreenhouseJobs(fetch, { sample })
      logPreview(result, exportSnapshot ? console.error : console.log)
      if (exportSnapshot) {
        console.log(JSON.stringify(result.jobs))
      } else if (apply) {
        await applyJobs(result.jobs)
      } else {
        console.log('No catalog changes written.')
      }
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
