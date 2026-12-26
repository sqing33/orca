export type SelfHostedRelayConfig = {
  url: string
  groupSecret: string
  groupUserId: string
  groupProfileId: string
  groupOrgId: string
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
}

function isCanonicalOrigin(value: string): boolean {
  try {
    const parsed = new URL(value)
    const loopback = isLoopbackHostname(parsed.hostname)
    return (
      parsed.origin === value &&
      parsed.pathname === '/' &&
      !parsed.search &&
      !parsed.hash &&
      (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && loopback))
    )
  } catch {
    return false
  }
}

type SelfHostedRelayEnv = Readonly<Record<string, string | undefined>>

export function selfHostedRelayEnabled(env: SelfHostedRelayEnv = processEnv()): boolean {
  return env?.ORCA_SELF_HOSTED_RELAY?.trim() === '1'
}

export function readSelfHostedRelayEnv(
  env: SelfHostedRelayEnv = processEnv()
): SelfHostedRelayConfig | null {
  if (!env || env.ORCA_SELF_HOSTED_RELAY?.trim() !== '1') {
    return null
  }
  const url = env.ORCA_SELF_HOSTED_RELAY_URL?.trim() ?? ''
  const groupSecret = env.ORCA_SELF_HOSTED_RELAY_GROUP_SECRET?.trim() ?? ''
  if (!url || !groupSecret || !isCanonicalOrigin(url)) {
    return null
  }
  const field = (name: string, fallback: string): string => {
    const value = env[name]?.trim()
    return value && value.length > 0 ? value : fallback
  }
  return {
    url,
    groupSecret,
    groupUserId: field('ORCA_SELF_HOSTED_RELAY_GROUP_USER_ID', 'self-host'),
    groupProfileId: field('ORCA_SELF_HOSTED_RELAY_GROUP_PROFILE_ID', 'self-host'),
    groupOrgId: field('ORCA_SELF_HOSTED_RELAY_GROUP_ORG_ID', 'self-host')
  }
}

function processEnv(): SelfHostedRelayEnv {
  return typeof process === 'undefined' ? {} : process.env
}
