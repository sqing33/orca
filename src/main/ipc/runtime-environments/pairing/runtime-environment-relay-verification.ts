import { randomBytes, randomUUID } from 'node:crypto'
import { RemoteRuntimeSharedControlConnection } from '../../../../shared/remote-runtime/control/remote-runtime-shared-control-connection'
import { relayRuntimeChannelOpener } from '../../../../shared/remote-runtime/control/remote-runtime-relay-authenticated-channel'
import type { AuthenticatedRuntimeChannelOpener } from '../../../../shared/remote-runtime/control/remote-runtime-authenticated-channel'
import { RelayRuntimeDialMemory } from '../../../../shared/remote-runtime/control/remote-runtime-relay-dial-memory'
import type { PairedRuntimeConnection } from '../../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { NODE_RELAY_CLIENT_PLATFORM } from '../../../../shared/remote-runtime/relay/client/node/node-relay-client-platform'
import type { RuntimeStatus } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { relayCredentialStoreFor } from '../../../runtime/environments/connections/runtime-environment-relay-link'

const VERIFY_TIMEOUT_MS = 15_000

/**
 * Verifies a relay-only pairing by opening its real Relay channel and asking status.get.
 * The opener installs the resume credential into the persistent store before the channel is ready.
 */
export async function verifyRelayPairingConnection(
  connection: PairedRuntimeConnection
): Promise<{ ok: true; status: RuntimeStatus } | { ok: false; error: unknown }> {
  const store = relayCredentialStoreFor(connection)
  const memory = new RelayRuntimeDialMemory()
  const control = new RemoteRuntimeSharedControlConnection(connection, {
    environmentId: `relay-verify-${randomUUID()}`,
    binaryChannels: true,
    appHeartbeat: {},
    openChannel: (clientCapabilities: readonly string[]): AuthenticatedRuntimeChannelOpener =>
      relayRuntimeChannelOpener(connection, {
        platform: NODE_RELAY_CLIENT_PLATFORM,
        store,
        clientCapabilities,
        randomBytes: (length) => new Uint8Array(randomBytes(length)),
        newId: randomUUID,
        memory
      })
  })
  try {
    const response = await control.request<RuntimeStatus>(
      'status.get',
      undefined,
      VERIFY_TIMEOUT_MS
    )
    if (!response.ok) {
      return { ok: false, error: new Error(response.error.message) }
    }
    return { ok: true, status: response.result }
  } catch (error) {
    return { ok: false, error }
  } finally {
    control.close()
  }
}
