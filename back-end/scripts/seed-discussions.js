import {
  connectDatabase,
  disconnectDatabase,
} from '../db.js'
import { seedDiscussionCatalog } from '../discussion-seed.js'

try {
  await connectDatabase()

  const result = await seedDiscussionCatalog()

  console.log(`Inserted: ${result.inserted}`)
  console.log(`Existing: ${result.existing}`)

} catch {
  console.error('Discussion seed failed.')
  process.exitCode = 1

} finally {
  await disconnectDatabase()
}