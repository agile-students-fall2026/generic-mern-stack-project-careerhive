import mongoose from 'mongoose'

export const STAGES = ['Saved', 'Preparing', 'Applied', 'Interview', 'Offer', 'Rejected']

const historySchema = new mongoose.Schema({
  stage: { type: String, enum: STAGES, required: true },
  at: { type: String, required: true },
}, { _id: false })

const listingSnapshot = new mongoose.Schema({
  title: String,
  company: String,
  applicationUrl: String,
  deadline: String,
}, { _id: false })

const applicationSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  ownerEmail: { type: String, required: true, lowercase: true, trim: true },
  jobId: { type: String, required: true },
  listing: listingSnapshot,
  stage: { type: String, enum: STAGES, default: 'Saved' },
  note: { type: String, default: '', maxlength: 1000 },
  updatedAt: { type: String, required: true },
  history: { type: [historySchema], default: [] },
})

applicationSchema.index({ ownerEmail: 1, jobId: 1 }, { unique: true })

export default mongoose.models.Application || mongoose.model('Application', applicationSchema)
