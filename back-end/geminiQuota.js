export const quotaMessage = 'AI features are paused because the Gemini quota has run out. You can still edit and save your profile by hand.'

// Call with a failed Gemini response before reporting a general failure.
export async function throwIfQuotaExceeded(response) {
  const body = await response.json().catch(() => null)
  if (response.status === 429 || body?.error?.status === 'RESOURCE_EXHAUSTED') {
    throw Object.assign(new Error(quotaMessage), { status: 429, code: 'AI_QUOTA_EXCEEDED' })
  }
}
