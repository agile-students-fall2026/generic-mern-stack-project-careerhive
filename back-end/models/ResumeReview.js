import mongoose from 'mongoose'

const field = new mongoose.Schema({
    value: { type: String, default: '' },
    evidence: { type: String, default: '' },
    status: { type: String, required: true, enum: ['found', 'unknown', 'needs-review'] },
}, { _id: false })

const resumeReviewSchema = new mongoose.Schema({
    ownerEmail: { type: String, required: true, unique: true, lowercase: true, trim: true },
    resumeId: { type: String, required: true },
    resumeUpdatedAt: { type: Date, required: true },
    profileRevision: { type: Number, required: true },
    degree: { type: field, required: true },
    major: { type: field, required: true },
    school: { type: field, required: true },
    graduationDate: { type: field, required: true },
    workAuthorization: { type: field, required: true },
    skills: { type: [field], required: true },
})

export default mongoose.models.ResumeReview || mongoose.model('ResumeReview', resumeReviewSchema)
