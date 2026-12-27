export type OtpPurpose = 'signup' | 'login'
export type OtpRequest = { email: string; purpose: OtpPurpose }

const STORAGE_KEY = 'staynest.otp.request'

/**
 * Remembers which email (and why) a code was sent for, so the OTP page
 * survives a page refresh even if router state is lost.
 */
export function stashOtpRequest(request: OtpRequest): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(request))
  } catch {
    /* storage unavailable — router state still works */
  }
}

export function readOtpRequest(): OtpRequest | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<OtpRequest>
    if (typeof parsed.email !== 'string') return null
    if (parsed.purpose !== 'signup' && parsed.purpose !== 'login') return null
    return { email: parsed.email, purpose: parsed.purpose }
  } catch {
    return null
  }
}

export function clearOtpRequest(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    /* ignore */
  }
}
