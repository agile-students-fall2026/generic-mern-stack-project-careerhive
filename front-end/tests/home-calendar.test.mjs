import assert from 'node:assert/strict'
import test from 'node:test'
import {
    calendarCells,
    eligibleDeadlines,
    monthStart,
    shiftMonth,
    utcDay,
} from '../src/pages/homeCalendar.js'

const today = utcDay('2026-12-05')

test('moves across the December to January boundary', () => {
    const december = monthStart(utcDay('2026-12-15'))
    const january = shiftMonth(december, 1)
    assert.equal(january, utcDay('2027-01-01'))
    assert.equal(shiftMonth(january, -1), december)
    assert.equal(calendarCells(january)[5], utcDay('2027-01-01'))
    assert.equal(calendarCells(january).at(-1), utcDay('2027-01-31'))
})

test('keeps a date on its UTC day', () => {
    assert.equal(utcDay('2027-01-15'), Date.UTC(2027, 0, 15))
    assert.equal(utcDay(''), null)
})

test('lists every eligible job on a date and drops the others', () => {
    const jobs = [
        { id: 'one', title: 'Alpha', deadline: '2027-01-15' },
        { id: 'two', title: 'Beta', deadline: '2027-01-15' },
        { id: 'old', title: 'Old', deadline: '2026-12-01' },
        { id: 'blank', title: 'Blank', deadline: null },
    ]
    const applications = [
        { id: 'a', jobId: 'one', stage: 'Applied' },
        { id: 'b', jobId: 'two', stage: 'Saved' },
        { id: 'c', jobId: 'old', stage: 'Applied' },
        { id: 'd', jobId: 'blank', stage: 'Applied' },
        { id: 'e', jobId: 'one', stage: 'Rejected' },
        { id: 'f', jobId: 'two', stage: 'Offer' },
    ]
    const rows = eligibleDeadlines(applications, jobs, today)
    assert.deepEqual(rows.map((row) => row.application.id), ['a', 'b'])

    const updated = applications.map((application) => (
        application.id === 'a' ? { ...application, stage: 'Rejected' } : application
    ))
    assert.deepEqual(eligibleDeadlines(updated, jobs, today).map((row) => row.application.id), ['b'])
})