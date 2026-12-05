import mongoose from 'mongoose'
import Profile from './models/Profile.js'

function publicProfile(doc) {
    const plain = typeof doc.toObject === 'function' ? doc.toObject() : doc
    return {
        id: plain.id,
        revision: plain.revision,
        name: plain.name,
        email: plain.email,
        photo: plain.photo,
        degree: plain.degree,
        major: plain.major,
        school: plain.school,
        graduationDate: plain.graduationDate,
        skills: [...plain.skills],
        lookingFor: [...plain.lookingFor],
        locations: [...plain.locations],
        workAuthorization: plain.workAuthorization,
    }
}

export async function storeProfile(accountEmail, profile) {
    if (mongoose.connection.readyState !== 1) throw new Error('Database is not connected')
    const saved = await Profile.findOneAndUpdate(
        { accountEmail },
        { ...profile, accountEmail },
        { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    )
    return publicProfile(saved)
}

export async function loadStoredProfile(accountEmail) {
    if (mongoose.connection.readyState !== 1 || !accountEmail) return null
    const doc = await Profile.findOne({ accountEmail }).lean()
    return doc ? publicProfile(doc) : null
}
