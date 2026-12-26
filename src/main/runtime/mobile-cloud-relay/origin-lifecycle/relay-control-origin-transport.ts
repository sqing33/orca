import { CloudRelayTransport } from '../../rpc/transports/relay-transport'
import type { RelayControlOriginOptions } from './relay-control-origin-options'

export function createRelayControlOriginTransport(input: {
  options: RelayControlOriginOptions
  isClosed: () => boolean
  onConnectionClosed: (connectionId: string) => void
  onDataDialSettled: (connectionId: string, openedAfterMs: number | null, attached: boolean) => void
}): { transport: CloudRelayTransport; detach: () => void } {
  const { options } = input
  const transport = new CloudRelayTransport({
    cellUrl: options.assignment.cellUrl,
    relayHostId: options.relayHostId,
    generation: 0,
    createSocket: options.createDataSocket,
    prepareEarlyE2EE: (relayTransport, metadata, e2eeHelloJson) =>
      options.mobileSocketWiring.prepareEarlyRelayE2EE(relayTransport, metadata, e2eeHelloJson),
    onConnectionClosed: input.onConnectionClosed,
    onDataDialSettled: (connectionId, openedAfterMs, attached) => {
      // Closing terminates sockets mid-dial; that is not evidence about the path.
      if (!input.isClosed()) {
        input.onDataDialSettled(connectionId, openedAfterMs, attached)
      }
    }
  })
  const detach = options.mobileSocketWiring.attachTransport(transport, (ws) =>
    transport.metadataFor(ws)
  )
  return { transport, detach }
}
