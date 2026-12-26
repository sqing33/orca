export const ENROLLMENT_PASSWORD_MIN_LENGTH = 8
export const ENROLLMENT_PASSWORD_MAX_LENGTH = 256

export type EnrollmentPasswordFailure =
  | 'too_short'
  | 'too_long'
  | 'needs_letter'
  | 'needs_digit'
  | 'whitespace'

export function validateEnrollmentPassword(
  value: string
): { ok: true } | { ok: false; reason: EnrollmentPasswordFailure } {
  if (value.length < ENROLLMENT_PASSWORD_MIN_LENGTH) {
    return { ok: false, reason: 'too_short' }
  }
  if (value.length > ENROLLMENT_PASSWORD_MAX_LENGTH) {
    return { ok: false, reason: 'too_long' }
  }
  if (/\s/.test(value)) {
    return { ok: false, reason: 'whitespace' }
  }
  if (!/[A-Za-z]/.test(value)) {
    return { ok: false, reason: 'needs_letter' }
  }
  if (!/\d/.test(value)) {
    return { ok: false, reason: 'needs_digit' }
  }
  return { ok: true }
}

export function generateEnrollmentKey(randomBytes: (length: number) => Uint8Array): string {
  return encodeBase64Url(randomBytes(32))
}

function encodeBase64Url(value: Uint8Array): string {
  let binary = ''
  for (const byte of value) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
