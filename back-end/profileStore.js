import mongoose from 'mongoose'
import Profile from './models/Profile.js'
import { replaceProfile } from './auth.js'

function publicProfile(doc) {
    const plain = typeof doc.toObject === 'function' ? doc.toObject() : doc
    return {
        id: plain.id,
        accountEmail: plain.accountEmail,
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
    if (mongoose.connection.readyState !== 1) return profile
    const saved = await Profile.findOneAndUpdate(
        { accountEmail },
        { ...profile, accountEmail, revision: profile.revision + 1 },
        { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    )
    return publicProfile(saved)
}

export async function restoreStoredProfiles() {
    if (mongoose.connection.readyState !== 1) return
    const docs = await Profile.find().lean()
    for (const doc of docs) replaceProfile(doc.accountEmail, publicProfile(doc))
}