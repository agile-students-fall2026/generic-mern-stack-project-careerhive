import mongoose from 'mongoose'

const profileSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    accountEmail: { type: String, required: true, unique: true, lowercase: true, trim: true },
    revision: { type: Number, required: true, min: 1 },
    name: { type: String, default: '' },
    email: { type: String, required: true, lowercase: true, trim: true },
    photo: { type: String, default: '' },
    degree: { type: String, default: '' },
    major: { type: String, default: '' },
    school: { type: String, default: '' },
    graduationDate: { type: String, default: '' },
    skills: { type: [String], default: [] },
    lookingFor: { type: [String], default: [] },
    locations: { type: [String], default: [] },
    workAuthorization: { type: String, default: '' },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },
})

export default mongoose.models.Profile || mongoose.model('Profile', profileSchema)