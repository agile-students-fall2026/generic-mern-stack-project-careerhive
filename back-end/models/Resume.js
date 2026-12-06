import mongoose from 'mongoose'

const resumeSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    ownerEmail: { type: String, required: true, unique: true, lowercase: true, trim: true },
    filename: { type: String, required: true },
    status: { type: String, required: true, enum: ['active'] },
    text: { type: String, required: true },
    updatedAt: { type: Date, required: true },
})

export default mongoose.models.Resume || mongoose.model('Resume', resumeSchema)
