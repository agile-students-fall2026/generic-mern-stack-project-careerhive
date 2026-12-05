import { readFileSync } from 'node:fs'
import { mock } from 'node:test'
import mongoose from 'mongoose'

export const jobs = JSON.parse(readFileSync(new URL('../data/jobs.json', import.meta.url)))
const matches = JSON.parse(readFileSync(new URL('../data/matches.json', import.meta.url)))

export function mockJobCollection() {
  const collection = mongoose.connection.collection('jobs')
  const catalog = jobs.map((job, catalogOrder) => ({
    ...structuredClone(job),
    _id: job.id,
    catalogOrder,
    match: structuredClone(matches.find(match => match.jobId === job.id)),
  }))

  function project(record, projection = {}) {
    if (!record) return null
    const includes = Object.values(projection).some(value => value === 1)
    return Object.fromEntries(Object.entries(record).filter(([key]) =>
      includes ? projection[key] === 1 : projection[key] !== 0))
  }

  const find = mock.method(collection, 'find', (_filter, { projection }) => ({
    toArray: async () => catalog.map(record => project(record, projection)),
  }))
  const findOne = mock.method(collection, 'findOne', async ({ id }, { projection }) =>
    project(catalog.find(record => record.id === id), projection))

  return {
    catalog,
    restore() {
      find.mock.restore()
      findOne.mock.restore()
    },
  }
}
