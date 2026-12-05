import { connectDatabase, disconnectDatabase } from '../db.js'
import { seedJobCatalog } from '../job-seed.js'

try {
  await connectDatabase()
  const total = await seedJobCatalog()
  console.log(`Seeded ${total} sample jobs.`)
} catch {
  console.error('Job catalog seed failed. Check database configuration and write access.')
  process.exitCode = 1
} finally {
  await disconnectDatabase()
}
