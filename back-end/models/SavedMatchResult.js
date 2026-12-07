import mongoose from 'mongoose'

const resultSchema = new mongoose.Schema({
  jobId: { type: String, required: true },
  profileId: { type: String, required: true },
  profileRevision: { type: Number, required: true },
  score: { type: Number, required: true, min: 0, max: 100 },
  summary: { type: String, required: true },
  fitExplanation: [String],
  missingSkills: [String],
  keyQualifications: [String],
}, { _id: false })

const schema = new mongoose.Schema({
  _id: String,
  accountId: { type: String, required: true },
  result: { type: resultSchema, required: true },
}, { bufferCommands: false, versionKey: false })

export default mongoose.model('SavedMatchResult', schema)
