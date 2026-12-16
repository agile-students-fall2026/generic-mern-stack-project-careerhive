// Sends reset links through Brevo. Returns undefined when email is not configured.
export function configureResetEmail({ APP_URL, BREVO_API_KEY, RESET_EMAIL_FROM }) {
  if (!APP_URL || !BREVO_API_KEY || !RESET_EMAIL_FROM) return undefined

  return {
    origin: APP_URL,
    async deliver(link, email) {
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-key': BREVO_API_KEY },
        body: JSON.stringify({
          sender: { name: 'CareerHive', email: RESET_EMAIL_FROM },
          to: [{ email }],
          subject: 'Reset your CareerHive password',
          textContent: `Open this link to set a new CareerHive password:\n\n${link}\n\nThe link works once and expires in 15 minutes. If you did not ask for this, you can ignore this email.`,
        }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) throw new Error(`Email provider returned HTTP ${response.status}.`)
    },
  }
}
