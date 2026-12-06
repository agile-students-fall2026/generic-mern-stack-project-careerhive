import { randomUUID } from 'node:crypto'
import Resume from './models/Resume.js'
import { discardResumeReview } from './resumeReviewStore.js'

function publicResume(doc) {
    const plain = typeof doc.toObject === 'function' ? doc.toObject() : doc
    return {
        id: plain.id,
        filename: plain.filename,
        status: plain.status,
        updatedAt: plain.updatedAt,
    }
}

export async function loadResume(ownerEmail) {
    if (!ownerEmail) return null
    const doc = await Resume.findOne({ ownerEmail }).select('id filename status updatedAt').lean()
    return doc ? publicResume(doc) : null
}

export async function loadResumeText(ownerEmail) {
    if (!ownerEmail) return null
    return Resume.findOne({ ownerEmail }).select('id text updatedAt').lean()
}

export async function replaceResume(ownerEmail, { filename, text }) {
    const existing = await Resume.findOne({ ownerEmail }).select('id')
    const saved = await Resume.findOneAndUpdate(
        { ownerEmail },
        {
            id: existing?.id || 'resume-' + randomUUID(),
            ownerEmail,
            filename,
            status: 'active',
            text,
            updatedAt: new Date(),
        },
        { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true }
    )
    await discardResumeReview(ownerEmail).catch(() => {})
    return publicResume(saved)
}
