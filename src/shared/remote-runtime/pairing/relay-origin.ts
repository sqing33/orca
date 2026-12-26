const LOOPBACK_RELAY_HOSTS: Record<string, true> = {
  '127.0.0.1': true,
  localhost: true,
  '[::1]': true,
  '::1': true
}

/** Relay origins are HTTPS, with loopback HTTP allowed for local development. */
export function isCanonicalRelayOrigin(value: string): boolean {
  try {
    const parsed = new URL(value)
    const loopback = LOOPBACK_RELAY_HOSTS[parsed.hostname] === true
    return (
      parsed.origin === value &&
      (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && loopback))
    )
  } catch {
    return false
  }
}
