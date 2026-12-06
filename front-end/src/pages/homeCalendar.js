export function utcDay(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '')
    if (!match) return null
    return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

export function todayUtc(now = new Date()) {
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
}

export function monthStart(day) {
    const date = new Date(day)
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)
}

export function shiftMonth(start, count) {
    const date = new Date(start)
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + count, 1)
}

export function monthTitle(start) {
    return new Intl.DateTimeFormat('en-US', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
    }).format(new Date(start))
}

export function dayLabel(day, count, today) {
    const name = new Intl.DateTimeFormat('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
    }).format(new Date(day))
    const deadlines = count === 0 ? 'no deadlines' : count === 1 ? '1 deadline' : count + ' deadlines'
    return name + ', ' + deadlines + (day === today ? ', today' : '')
}

export function calendarCells(start) {
    const date = new Date(start)
    const blanks = date.getUTCDay()
    const days = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
    const cells = []
    for (let index = 0; index < blanks; index += 1) cells.push(null)
    for (let day = 1; day <= days; day += 1) {
        cells.push(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), day))
    }
    return cells
}

export function eligibleDeadlines(applications, jobs, today) {
    const rows = []
    applications.forEach((application) => {
        if (application.stage === 'Offer' || application.stage === 'Rejected') return
        const job = jobs.find((item) => item.id === application.jobId)
        const deadline = utcDay(job && job.deadline)
        if (deadline === null || deadline < today) return
        rows.push({ application, job, deadline })
    })
    rows.sort((a, b) => a.deadline - b.deadline || a.job.title.localeCompare(b.job.title))
    return rows
}