import { expect, it } from 'vitest'
import { parseRpcRequestParams } from '../dispatch/dispatcher-request-parsing'
import { PRESET_PROVIDER_METHODS } from './preset-providers'

it('presetProviders.list takes no params, so an omitted or null payload parses', () => {
  const method = PRESET_PROVIDER_METHODS.find(
    (candidate) => candidate.name === 'presetProviders.list'
  )
  if (!method) {
    throw new Error('presetProviders.list is not registered')
  }
  expect(method.params).toBeNull()
  for (const params of [undefined, null]) {
    const parsed = parseRpcRequestParams(
      { id: 'test', authToken: '', method: 'presetProviders.list', params },
      method,
      { runtimeId: 'test' }
    )
    expect(parsed.error).toBeUndefined()
  }
})
