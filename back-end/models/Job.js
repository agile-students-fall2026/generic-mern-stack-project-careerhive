import mongoose from 'mongoose'

const sourceSchema = new mongoose.Schema({
  provider: String,
  board: String,
  postId: Number,
  lastCheckedAt: Date,
}, { _id: false })

const listingFields = {
  id: { type: String, required: true, unique: true },
  title: { type: String, required: true },
  company: { type: String, required: true },
  location: { type: String, required: true },
  workArrangement: { type: String, enum: ['remote', 'hybrid', 'on-site', 'unknown'], default: 'unknown' },
  term: String,
  deadline: String,
  postedAt: String,
  pay: String,
  sponsorsVisa: Boolean,
  matchScore: { type: Number, min: 0, max: 100 },
  workAuthorization: String,
  matchSummary: String,
  description: [String],
  requirements: [String],
  jobType: String,
  experienceLevel: { type: String, enum: ['new-graduate', 'junior', 'senior'], default: 'new-graduate' },
  logoUrl: String,
  applicationUrl: String,
  source: sourceSchema,
}

const matchSchema = new mongoose.Schema({
  jobId: String,
  profileId: String,
  profileRevision: Number,
  score: { type: Number, min: 0, max: 100 },
  summary: String,
  fitExplanation: [String],
  missingSkills: [String],
  keyQualifications: [String],
  skillWeights: { type: Map, of: Number },
}, { _id: false })

const jobSchema = new mongoose.Schema({
  ...listingFields,
  catalogOrder: Number,
  match: matchSchema,
}, { autoCreate: false, autoIndex: false, bufferCommands: false, versionKey: false })

export const jobListingFields = Object.keys(listingFields)
export const jobListingProjection = `${jobListingFields.join(' ')} -_id`
export default mongoose.model('Job', jobSchema)
