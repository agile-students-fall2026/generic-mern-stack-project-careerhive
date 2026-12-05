import Account from './models/Account.js'

export const mongoAccounts = {
  async initialize() {
    await Account.init()
  },

  async findByEmail(email) {
    return Account.findOne({ email })
      .select('+passwordSalt +passwordHash')
      .lean()
      .exec()
  },

  async create(input) {
    const account = await Account.create({
      email: input.email,
      name: input.name,
      profileId: input.profileId,
      passwordSalt: input.passwordSalt,
      passwordHash: input.passwordHash,
    })

    return account.toObject()
  },

  async addSession(account, session) {
    const filter = {
      _id: account._id,
      passwordHash: account.passwordHash,
    }

    await Account.updateOne(filter, {
      $pull: {
        activeSessions: {
          expiresAt: { $lte: new Date() },
        },
      },
    })

    const result = await Account.updateOne(filter, {
      $push: { activeSessions: session },
    }, {
      runValidators: true,
    })

    return result.matchedCount === 1
  },

  async findBySession(accountId, jti) {
    return Account.findOne({
      _id: accountId,
      activeSessions: {
        $elemMatch: {
          jti,
          expiresAt: { $gt: new Date() },
        },
      },
    }).lean().exec()
  },

  async removeSession(accountId, jti) {
    await Account.updateOne(
      { _id: accountId },
      { $pull: { activeSessions: { jti } } }
    )
  },

  async replacePassword(account, credentials) {
    const result = await Account.updateOne({
      _id: account._id,
      passwordHash: account.passwordHash,
    }, {
      $set: {
        passwordSalt: credentials.passwordSalt,
        passwordHash: credentials.passwordHash,
        activeSessions: [],
      },
    }, {
      runValidators: true,
    })

    return result.matchedCount === 1
  },
}
