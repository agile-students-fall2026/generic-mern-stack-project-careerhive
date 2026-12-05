
import mongoose from 'mongoose'

const sessionSchema = new mongoose.Schema({
  jti: {
    type: String,
    required: true,
  },
  expiresAt: {
    type: Date,
    required: true,
  },
}, { _id: false })

const accountSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  },
  name: {
    type: String,
    trim: true,
    default: '',
  },
  profileId: {
    type: String,
    required: true,
  },
  passwordSalt: {
    type: String,
    required: true,
    select: false,
    match: /^[a-f0-9]{32}$/,
  },
  passwordHash: {
    type: String,
    required: true,
    select: false,
    match: /^[a-f0-9]{64}$/,
  },

  activeSessions: {
  type: [sessionSchema],
  default: [],
  select: false,
},
}, {
  collection: 'accounts',
  toJSON: {
    transform: (_, result) => {
      delete result.passwordSalt
      delete result.passwordHash
      delete result.activeSessions
      return result
    },
  },
})

export default mongoose.models.Account ||
  mongoose.model('Account', accountSchema)
