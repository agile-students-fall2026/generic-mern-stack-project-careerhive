import mongoose from 'mongoose'

export const DISCUSSION_TOPICS = [
  'Interview',
  'Assessment',
  'Sponsorship',
  'Update',
]

// `mine` is only added for the post's own author, so anonymous posts stay anonymous to everyone else.
export function publicDiscussion(record, viewerId) {
  const mine = viewerId && record.authorAccountId &&
    String(record.authorAccountId) === String(viewerId)

  return {
    id: record.id,
    jobId: record.jobId,
    topic: record.topic,
    body: record.body,
    anonymous: record.anonymous,
    author: record.anonymous ? 'Anonymous' : record.author,
    createdAt: new Date(record.createdAt).toISOString(),
    ...(mine && { mine: true }),
  }
}

const discussionSchema = new mongoose.Schema({
  id: {
    type: String,
    required: true,
    unique: true,
  },
  jobId: {
    type: String,
    required: true,
  },
  authorAccountId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Account',
    required: function () {
      return !this.seeded
    },
    select: false,
  },
  author: {
    type: String,
    default: '',
  },
  topic: {
    type: String,
    enum: DISCUSSION_TOPICS,
    required: true,
  },
  body: {
    type: String,
    required: true,
    trim: true,
  },
  anonymous: {
    type: Boolean,
    default: false,
    required: true,
  },
  createdAt: {
    type: Date,
    default: Date.now,
    required: true,
  },
  seeded: {
    type: Boolean,
    default: false,
    select: false,
  },
  requestId: {
    type: String,
    select: false,
  },
}, {
  collection: 'discussions',
  toJSON: {
    transform: (_, record) => publicDiscussion(record),
  },
})

discussionSchema.index({
  jobId: 1,
  createdAt: -1,
})

discussionSchema.index({
  jobId: 1,
  topic: 1,
  createdAt: -1,
})

discussionSchema.index(
  { authorAccountId: 1, requestId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      requestId: { $type: 'string' },
    },
  }
)

export default mongoose.models.Discussion ||
  mongoose.model('Discussion', discussionSchema)
