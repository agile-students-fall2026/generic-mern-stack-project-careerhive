
import assert from 'node:assert/strict'
import { expect } from 'chai'
import Account from '../models/Account.js'

const valid = {
  email: '  Student@Example.test  ',
  name: 'Test Student',
  profileId: 'profile-test',
  passwordSalt: 'a'.repeat(32),
  passwordHash: 'b'.repeat(64),
}

describe('Account model', () => {
  it('accepts an account and normalizes its email', async () => {
    const account = new Account(valid)

    await account.validate()

    expect(account.email).to.equal('student@example.test')
    expect(account.profileId).to.equal('profile-test')
  })

  it('rejects an invalid email', async () => {
    const account = new Account({
      ...valid,
      email: 'invalid-email',
    })

    await assert.rejects(
      account.validate(),
      error => Boolean(error.errors?.email)
    )
  })

  it('requires password hash and salt', async () => {
    const account = new Account({
      ...valid,
      passwordSalt: undefined,
      passwordHash: undefined,
    })

    await assert.rejects(
      account.validate(),
      error => Boolean(
        error.errors?.passwordSalt &&
        error.errors?.passwordHash
      )
    )
  })

  it('does not expose password material in JSON', () => {
    const account = new Account(valid)
    const result = account.toJSON()

    expect(result).not.to.have.property('passwordHash')
    expect(result).not.to.have.property('passwordSalt')
  })

  it('defines a unique email index', () => {
    const indexes = Account.schema.indexes()

    expect(indexes.some(([fields, options]) =>
      fields.email === 1 && options.unique === true
    )).to.equal(true)
  })
})
