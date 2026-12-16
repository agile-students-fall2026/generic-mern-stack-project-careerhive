import { stateNames } from '../data/profileChoices.js'

const roleLabels = {
  internship: 'Internships',
  'entry-level': 'Full-time entry-level roles',
}

function matchesLocation(job, locations) {
  const listing = job.location.trim().toLowerCase()
  const region = job.location.split(',')[1]?.trim()
  const state = region && (stateNames[region.toUpperCase()] ?? region).toLowerCase()
  return locations.some(location => {
    const preferred = location.trim().toLowerCase()
    return preferred === listing || preferred === state
      || (preferred === 'remote' && job.workArrangement === 'remote')
  })
}

export function recommendJobs(jobs, matches, { lookingFor = [], locations = [] }) {
  const ranked = jobs.flatMap(job => {
    const data = matches.get(job.id)?.data
    return data?.jobId === job.id && data.score > 0 ? [{ job, data }] : []
  }).sort((a, b) => b.data.score - a.data.score)
  const preferred = ranked.filter(({ job }) =>
    (!lookingFor.length || lookingFor.includes(roleLabels[job.jobType]))
    && (!locations.length || matchesLocation(job, locations)))

  return {
    recommendations: (preferred.length ? preferred : ranked).slice(0, 2),
    outsidePreferences: ranked.length > 0 && preferred.length === 0,
  }
}
