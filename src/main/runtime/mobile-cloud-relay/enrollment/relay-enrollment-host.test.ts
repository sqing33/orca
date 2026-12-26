import { randomBytes, scryptSync } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  computeEnrollmentProof,
  encodeEnrollmentProof,
  encodeEnrollmentTranscript
} from '../../../../shared/remote-runtime/pairing/enrollment-transcript'
import { RelayEnrollmentHost, type EnrolledDeviceInput } from './relay-enrollment-host'
import { getHostEnrollmentService } from './relay-enrollment-service'

const PASSWORD = 'Passw0rd123'
const RELAY_HOST_ID = 'HostHostHostHost'
const OWNER_IDENTITY_KEY = 'owner-1'
const REQ_ID = 'req-1'
const DEVICE_ID = 'device-1'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'relay-enrollment-host-'))
  dirs.push(dir)
  const service = getHostEnrollmentService(dir)
  const addEnrolledRuntimeDevice = vi.fn((input: EnrolledDeviceInput) => input)
  return { service, registry: { addEnrolledRuntimeDevice } }
}

describe('RelayEnrollmentHost', () => {
  it('accepts a proof derived from the matching password and stores the enrolled device', async () => {
    const { service, registry } = setup()
    await service.setPassword(PASSWORD)
    const host = new RelayEnrollmentHost()
    const clientPublicKeyB64 = randomBytes(32).toString('base64')
    const begin = host.handleBegin({
      relayHostId: RELAY_HOST_ID,
      ownerIdentityKey: OWNER_IDENTITY_KEY,
      request: {
        type: 'enroll-begin',
        v: 1,
        reqId: REQ_ID,
        relayDeviceId: DEVICE_ID,
        clientPublicKeyB64,
        clientName: '  Laptop  '
      },
      service
    })
    if (begin.type !== 'enroll-challenge') {
      throw new Error(`expected challenge, got ${begin.code}`)
    }
    const derived = scryptSync(PASSWORD, Buffer.from(begin.saltB64, 'base64'), begin.kdf.keyLen, {
      N: begin.kdf.N,
      r: begin.kdf.r,
      p: begin.kdf.p,
      maxmem: 128 * 1024 * 1024
    })
    const transcript = encodeEnrollmentTranscript({
      relayHostId: RELAY_HOST_ID,
      relayDeviceId: DEVICE_ID,
      clientPublicKeyB64,
      nonceB64: begin.nonceB64
    })
    const proofB64 = encodeEnrollmentProof(
      computeEnrollmentProof(new Uint8Array(derived), transcript)
    )
    const approved = host.handleComplete({
      relayHostId: RELAY_HOST_ID,
      ownerIdentityKey: OWNER_IDENTITY_KEY,
      request: { type: 'enroll-complete', v: 1, reqId: REQ_ID, proofB64 },
      registry,
      service
    })
    expect(approved).toEqual({
      type: 'enroll-approved',
      v: 1,
      reqId: REQ_ID,
      relayDeviceId: DEVICE_ID
    })
    expect(registry.addEnrolledRuntimeDevice).toHaveBeenCalledWith({
      deviceId: DEVICE_ID,
      devicePublicKeyB64: clientPublicKeyB64,
      name: 'Laptop',
      relayBinding: {
        relayHostId: RELAY_HOST_ID,
        relayDeviceId: DEVICE_ID,
        ownerIdentityKey: OWNER_IDENTITY_KEY
      }
    })
  })

  it('rejects a wrong proof once and refuses enrollment while disabled', async () => {
    const { service, registry } = setup()
    const host = new RelayEnrollmentHost()
    const clientPublicKeyB64 = randomBytes(32).toString('base64')
    const request = {
      type: 'enroll-begin' as const,
      v: 1 as const,
      reqId: REQ_ID,
      relayDeviceId: DEVICE_ID,
      clientPublicKeyB64,
      clientName: 'Laptop'
    }
    expect(
      host.handleBegin({
        relayHostId: RELAY_HOST_ID,
        ownerIdentityKey: OWNER_IDENTITY_KEY,
        request,
        service
      })
    ).toEqual({ type: 'control-error', reqId: REQ_ID, code: 'enrollment_disabled' })

    await service.setPassword(PASSWORD)
    const begin = host.handleBegin({
      relayHostId: RELAY_HOST_ID,
      ownerIdentityKey: OWNER_IDENTITY_KEY,
      request,
      service
    })
    expect(begin.type).toBe('enroll-challenge')
    expect(
      host.handleComplete({
        relayHostId: RELAY_HOST_ID,
        ownerIdentityKey: OWNER_IDENTITY_KEY,
        request: {
          type: 'enroll-complete',
          v: 1,
          reqId: REQ_ID,
          proofB64: randomBytes(32).toString('base64')
        },
        registry,
        service
      })
    ).toEqual({ type: 'control-error', reqId: REQ_ID, code: 'invalid_proof' })
    expect(registry.addEnrolledRuntimeDevice).not.toHaveBeenCalled()
  })
})
