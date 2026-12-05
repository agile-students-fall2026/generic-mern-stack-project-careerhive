import { expect } from 'chai'
import Profile from '../models/Profile.js'

const valid = {
    id: 'profile-myra',
    accountEmail: 'Myra.Rafiq@nyu.edu',
    revision: 1,
    name: 'Myra Rafiq',
    email: 'myra.rafiq@nyu.edu',
    photo: '',
    degree: 'B.S.',
    major: 'Computer Science',
    school: 'New York University',
    graduationDate: '2028-05-01',
    skills: ['Python'],
    lookingFor: ['Internships'],
    locations: ['New York, NY'],
    workAuthorization: 'F-1 student (will need sponsorship)',
}

describe('Profile model', () => {
    it('accepts a valid profile and stores the account email in lowercase', () => {
        const profile = new Profile(valid)
        expect(profile.validateSync()).to.equal(undefined)
        expect(profile.accountEmail).to.equal('myra.rafiq@nyu.edu')
        expect(profile.revision).to.equal(1)
    })

    it('rejects a missing id and a revision below 1', () => {
        const error = new Profile({ ...valid, id: undefined, revision: 0 }).validateSync()
        expect(error.errors.id).to.exist
        expect(error.errors.revision).to.exist
    })

    it('requires the account email and the profile email', () => {
        const error = new Profile({ ...valid, accountEmail: undefined, email: undefined }).validateSync()
        expect(error.errors.accountEmail).to.exist
        expect(error.errors.email).to.exist
    })
})