import { readFileSync } from 'node:fs'
import { use, expect } from 'chai'
import { default as chaiHttp, request } from 'chai-http'
import app from '../test-support/app.js'

use(chaiHttp)
const profile = JSON.parse(readFileSync(new URL('../data/profile.json', import.meta.url), 'utf8'))
const roles = JSON.parse(readFileSync(new URL('../data/roles.json', import.meta.url), 'utf8'))

describe('profile routes', () => {
  let agent
  before(async () => {
    agent = request.agent(app)
    const accounts = JSON.parse(readFileSync(new URL('../data/accounts.json', import.meta.url), 'utf8'))
    const login = await agent.post('/api/login').send(accounts[0])
    expect(login).to.have.status(200)
  })
  after(() => agent.close())
    it('returns the saved profile', async () => {
        const res = await agent.get('/api/profile')
        expect(res).to.have.status(200)
        expect(res).to.be.json
        expect(res.headers['cache-control']).to.equal('no-store')
        expect(res.body).to.deep.equal(profile)
  })

    it('returns the role list', async () => {
        const res = await agent.get('/api/roles')
        expect(res).to.have.status(200)
        expect(res).to.be.json
        expect(res.body).to.deep.equal(roles)
    })

    it('rejects a profile with a role that is not in the list', async () => {
        const res = await agent.post('/api/profile').send({ ...profile, lookingFor: ['Nope'] })
        expect(res).to.have.status(400)
        expect(res.body).to.deep.equal({ error: 'Profile is not valid' })
        const current = await agent.get('/api/profile')
        expect(current.body).to.deep.equal(profile)
    })

    it('does not report a save when the database is disconnected', async () => {
        const posted = { ...profile, major: 'Information Systems' }
        const res = await agent.post('/api/profile').send(posted)
        expect(res).to.have.status(500)
        expect(res.body).to.deep.equal({ error: 'Profile could not be saved' })
        const current = await agent.get('/api/profile')
        expect(current.body).to.deep.equal(profile)
    })
})