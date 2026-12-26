/** Relay origins are canonical HTTP(S) origins; self-hosted relays may use plain HTTP on a LAN. */
export function isCanonicalRelayOrigin(value: string): boolean {
  try {
    const parsed = new URL(value)
    return parsed.origin === value && (parsed.protocol === 'https:' || parsed.protocol === 'http:')
  } catch {
    return false
  }
}
