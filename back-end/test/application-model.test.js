import { expect } from 'chai'
import Application from '../models/Application.js'

const valid = {
  id: 'application-1',
  ownerEmail: 'Myra.Rafiq@nyu.edu',
  jobId: 'brightspace-software-intern',
  updatedAt: '2026-12-02T00:00:00.000Z',
  history: [{ stage: 'Saved', at: '2026-12-02T00:00:00.000Z' }],
}

describe('Application model', () => {
  it('accepts a valid application and defaults the stage to Saved', () => {
    const application = new Application(valid)
    expect(application.validateSync()).to.equal(undefined)
    expect(application.stage).to.equal('Saved')
    expect(application.ownerEmail).to.equal('myra.rafiq@nyu.edu')
  })

  it('rejects an unknown stage', () => {
    const error = new Application({ ...valid, stage: 'Hired' }).validateSync()
    expect(error.errors.stage).to.exist
  })

  it('requires an owner and a job', () => {
    const error = new Application({ ...valid, ownerEmail: undefined, jobId: undefined }).validateSync()
    expect(error.errors.ownerEmail).to.exist
    expect(error.errors.jobId).to.exist
  })
})
