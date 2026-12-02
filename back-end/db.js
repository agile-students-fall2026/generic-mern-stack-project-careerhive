
import mongoose from 'mongoose'

import dotenv from 'dotenv'

import { fileURLToPath } from 'node:url'

dotenv.config({
  path: fileURLToPath(new URL('./.env', import.meta.url)),
  quiet: true,
})

export async function connectDatabase({

  test = false,

} = {}) {

  const useTestDatabase = test || process.env.NODE_ENV === 'test'

  const uri = useTestDatabase

    ? process.env.MONGODB_TEST_URI

    : process.env.MONGODB_URI


  const dbName = useTestDatabase

    ? process.env.MONGODB_TEST_DB_NAME
    
    : process.env.MONGODB_DB_NAME

  if (!uri || !dbName) {

    throw new Error('MongoDB environment configuration is missing.')

  }

  if (useTestDatabase && (

    !/^careerhive_test_[a-z0-9_]+$/.test(dbName) ||
    dbName === process.env.MONGODB_DB_NAME ||
    uri === process.env.MONGODB_URI

  )) {

    throw new Error('An isolated test database is required.')

  }

  if (mongoose.connection.readyState !== 0) {

    throw new Error('A MongoDB connection is already active.')

  }

  try {

    await mongoose.connect(uri, {

      dbName,
      serverSelectionTimeoutMS: 10000,

    })

    await mongoose.connection.db.command({ ping: 1 })

    return mongoose.connection

  } catch {
    
    await mongoose.disconnect().catch(() => {})

    throw new Error(
      'MongoDB connection failed. Check credentials, database access and the IP access list.'
    )
  }
}

export async function disconnectDatabase() {
  await mongoose.disconnect()
}
