export type SelfHostedRelayConfig = {
  url: string
  relayAccessKey: string
  groupUserId: string
  groupProfileId: string
  groupOrgId: string
}

export type SelfHostedRelayConfigInput = {
  url: string
  relayAccessKey: string
  groupUserId?: string
  groupProfileId?: string
  groupOrgId?: string
}

export type SelfHostedRelayConfigInputError = 'invalid_url' | 'missing_access_key'

function isLoopbackHostname(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
}

export function isCanonicalSelfHostedRelayOrigin(value: string): boolean {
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

function configField(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : fallback
}

export function normalizeSelfHostedRelayConfigInput(
  input: SelfHostedRelayConfigInput
):
  | { ok: true; config: SelfHostedRelayConfig }
  | { ok: false; reason: SelfHostedRelayConfigInputError } {
  const url = input.url?.trim() ?? ''
  const relayAccessKey = input.relayAccessKey?.trim() ?? ''
  if (!url || !isCanonicalSelfHostedRelayOrigin(url)) {
    return { ok: false, reason: 'invalid_url' }
  }
  if (!relayAccessKey) {
    return { ok: false, reason: 'missing_access_key' }
  }
  return {
    ok: true,
    config: {
      url,
      relayAccessKey,
      groupUserId: configField(input.groupUserId, 'self-host'),
      groupProfileId: configField(input.groupProfileId, 'self-host'),
      groupOrgId: configField(input.groupOrgId, 'self-host')
    }
  }
}

// The selected relay lives in the main process (persisted settings), not in the environment.
let activeSelfHostedRelayConfig: SelfHostedRelayConfig | null = null

export function setActiveSelfHostedRelayConfig(config: SelfHostedRelayConfig | null): void {
  activeSelfHostedRelayConfig = config
}

export function getActiveSelfHostedRelayConfig(): SelfHostedRelayConfig | null {
  return activeSelfHostedRelayConfig
}

export function selfHostedRelayEnabled(): boolean {
  return activeSelfHostedRelayConfig !== null
}
