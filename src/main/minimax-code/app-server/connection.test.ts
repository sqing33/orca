import { describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { McodeConnection, type McodeHttpError } from './connection'
import { asRecord, asString, McodeModelsSchema } from './protocol'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'

const fixture = fileURLToPath(new URL('../__fixtures__/fake-mcode-app-server.mjs', import.meta.url))

function launch(): ProviderProcessLaunch {
  return {
    command: process.execPath,
    args: [fixture],
    cwd: process.cwd(),
    env: { FAKE_MCODE_SCENARIO: 'basic' }
  }
}

function createdSessionId(raw: unknown): string | undefined {
  return asString(asRecord(raw)?.session_id)
}

function chunkText(event: Record<string, unknown>): string | undefined {
  if (event.type !== 6) {
    return undefined
  }
  return asString(asRecord(event.agent_message_chunk)?.msg_content)
}

describe('McodeConnection', () => {
  it('handshakes, tunnels HTTP calls, decodes split/base64 SSE chunks and reports HTTP errors', async () => {
    const connection = new McodeConnection(launch())
    try {
      const initialized = await connection.initialize()
      expect(initialized.serverInfo?.version).toBe('0.7.4')
      expect(initialized.capabilities?.desktopService?.transportProtocolVersion).toBe(2)

      const models = McodeModelsSchema.parse(
        await connection.call({ method: 'GET', path: '/models/list' })
      )
      expect(models.models.map((model) => model.model_id)).toEqual(['MiniMax-M3', 'MiniMax-M2.5'])

      const created = await connection.call({
        method: 'POST',
        path: '/agent/mavis/session',
        body: { workspace_dir: '/tmp' }
      })
      const sessionId = createdSessionId(created)
      expect(sessionId).toBe('mvs_fake_1')

      const events: Record<string, unknown>[] = []
      let startedStatus: number | undefined
      const handle = connection.openStream({
        method: 'POST',
        path: `/session/${sessionId}/message`,
        body: { content: 'ping' },
        timeoutMs: null,
        onStart: (status) => {
          startedStatus = status
        },
        onEvent: (event) => events.push(event)
      })
      const started = await handle.started
      const done = await handle.done
      expect(started.status).toBe(200)
      expect(startedStatus).toBe(200)
      expect(done.status).toBe(200)
      expect(events.map(chunkText).filter((text) => text !== undefined)).toEqual(['po', 'ng'])
      expect(events.some((event) => event.type === 'session_status')).toBe(true)
      expect(
        events.some((event) => event.type === 2 && 'usage' in (asRecord(event.agent_message) ?? {}))
      ).toBe(true)

      await expect(
        connection.call({ method: 'GET', path: '/session/missing' })
      ).rejects.toMatchObject({
        name: 'McodeHttpError',
        status: 404
      } satisfies Partial<McodeHttpError>)
    } finally {
      await connection.close()
    }
  })
})
