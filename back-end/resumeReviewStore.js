import ResumeReview from './models/ResumeReview.js'

const fields = ['degree', 'major', 'school', 'graduationDate', 'workAuthorization']

export function sameTime(left, right) {
    const first = new Date(left).getTime()
    const second = new Date(right).getTime()
    return Number.isFinite(first) && first === second
}

function publicReview(doc) {
    const plain = typeof doc.toObject === 'function' ? doc.toObject() : doc
    const review = {
        resumeId: plain.resumeId,
        resumeUpdatedAt: plain.resumeUpdatedAt,
        profileRevision: plain.profileRevision,
        skills: plain.skills.map(skill => ({
            value: skill.value,
            evidence: skill.evidence,
            status: skill.status,
        })),
    }
    for (const name of fields) {
        review[name] = {
            value: plain[name].value,
            evidence: plain[name].evidence,
            status: plain[name].status,
        }
    }
    return review
}

export async function loadResumeReview(ownerEmail) {
    if (!ownerEmail) return null
    const doc = await ResumeReview.findOne({ ownerEmail }).lean()
    return doc ? publicReview(doc) : null
}

export async function saveResumeReview(ownerEmail, review) {
    const saved = await ResumeReview.findOneAndUpdate(
        { ownerEmail },
        { ...review, ownerEmail },
        { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true }
    )
    return publicReview(saved)
}

export async function discardResumeReview(ownerEmail) {
    if (!ownerEmail) return
    await ResumeReview.deleteMany({ ownerEmail })
}

export function reviewIsCurrent(review, resume, profileRevision) {
    return Boolean(review && resume
        && review.resumeId === resume.id
        && review.profileRevision === profileRevision
        && sameTime(review.resumeUpdatedAt, resume.updatedAt))
}
