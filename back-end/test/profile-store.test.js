import { use, expect } from 'chai'
import { default as chaiHttp, request } from 'chai-http'
import app from '../app.js'
import Profile from '../models/Profile.js'
import { replaceProfile } from '../auth.js'
import { connectDatabase, disconnectDatabase } from '../db.js'
import { restoreStoredProfiles } from '../profileStore.js'

use(chaiHttp)

const email = 'profile-store@example.test'
const otherEmail = 'profile-store-b@example.test'

describe('stored profiles', () => {
    let agent

    before(async () => {
        await connectDatabase({ test: true })
        await Profile.deleteMany({ accountEmail: { $in: [email, otherEmail] } })
        agent = request.agent(app)
        const created = await agent.post('/api/signup').send({
            name: 'Store Test',
            email,
            password: 'demo-password',
        })
        expect(created).to.have.status(201)
    })

    after(async () => {
        await Profile.deleteMany({ accountEmail: { $in: [email, otherEmail] } })
        await disconnectDatabase()
        agent.close()
    })

    it('rejects a bad profile, then saves and restores the accepted one', async () => {
        const current = await agent.get('/api/profile')
        const rejected = await agent.post('/api/profile').send({ ...current.body, lookingFor: ['Nope'] })
        expect(rejected).to.have.status(400)
        expect((await agent.get('/api/profile')).body).to.deep.equal(current.body)

        const foreign = await agent.post('/api/profile').send({ ...current.body, id: 'someone-else', revision: 99 })
        expect(foreign).to.have.status(400)

        const saved = await agent.post('/api/profile').send({ ...current.body, major: 'Information Systems', revision: 99 })
        expect(saved).to.have.status(200)
        expect(saved.body.id).to.equal(current.body.id)
        expect(saved.body.email).to.equal(email)
        expect(saved.body.revision).to.equal(2)
        expect(saved.body.major).to.equal('Information Systems')

        const stored = await Profile.findOne({ accountEmail: email }).lean()
        expect(stored.revision).to.equal(2)
        expect(stored.id).to.equal(current.body.id)

        replaceProfile(email, current.body)
        expect((await agent.get('/api/profile')).body).to.deep.equal(current.body)
        await restoreStoredProfiles()
        expect((await agent.get('/api/profile')).body).to.deep.equal(saved.body)
    })

    it('stores a second account separately', async () => {
        const other = request.agent(app)
        const created = await other.post('/api/signup').send({
            name: 'Other',
            email: otherEmail,
            password: 'demo-password',
        })
        expect(created).to.have.status(201)
        const saved = await other.post('/api/profile').send({ ...created.body.profile, major: 'Biology' })
        expect(saved).to.have.status(200)
        expect((await agent.get('/api/profile')).body.major).to.equal('Information Systems')
        expect((await other.get('/api/profile')).body.major).to.equal('Biology')
        other.close()
    })
})