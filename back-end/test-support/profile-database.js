import mongoose from 'mongoose'

import { connectDatabase, disconnectDatabase } from '../db.js'
import Profile from '../models/Profile.js'

export async function connectProfileDatabase() {
  if (mongoose.connection.readyState !== 1) await connectDatabase({ test: true })
}

export async function disconnectProfileDatabase() {
  if (mongoose.connection.readyState !== 1) return
  await Profile.deleteMany({ accountEmail: /@example\.test$/ })
  await disconnectDatabase()
}
