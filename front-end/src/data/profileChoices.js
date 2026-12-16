export const majorChoices = [
  'Computer Science', 'Data Science', 'Information Systems',
  'Engineering', 'Business', 'Design', 'Other',
].map(value => ({ value, label: value }))

export const stateNames = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri',
  MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
  VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
}

export const stateChoices = Object.values(stateNames).map(value => ({ value, label: value }))

export const workChoices = [
  { value: 'U.S. citizen or permanent resident', label: 'U.S. citizen / green card' },
  { value: 'Canadian citizen', label: 'Canadian citizen' },
  { value: 'Authorized to work; future sponsorship needed (OPT)', label: 'OPT — future sponsorship' },
  { value: 'Authorized to work; future sponsorship needed (STEM OPT)', label: 'STEM OPT — future sponsorship' },
  { value: 'Requires visa sponsorship (e.g., H-1B)', label: 'Needs sponsorship (e.g., H-1B)' },
]

// shortcut: demo graduation terms are May/December; expand when other terms are required.
const firstYear = new Date().getFullYear() - 1
export const graduationChoices = Array.from({ length: 8 }, (_, index) => firstYear + index)
  .flatMap(year => [
    { value: `${year}-05-01`, label: `May ${year}` },
    { value: `${year}-12-01`, label: `December ${year}` },
  ])
