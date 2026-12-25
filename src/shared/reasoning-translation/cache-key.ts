import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'

export function reasoningTranslationSourceHash(text: string): string {
  return bytesToHex(sha256(utf8ToBytes(text))).slice(0, 32)
}

export function reasoningTranslationCacheKey(input: {
  readonly target: string
  readonly scope: string
  readonly messageId: string
  readonly source: string
  readonly engine: string
  readonly providerFingerprint: string
  readonly targetLanguage: string
}): string {
  return [
    input.target,
    input.scope,
    input.messageId,
    reasoningTranslationSourceHash(input.source),
    input.engine,
    input.providerFingerprint,
    input.targetLanguage
  ].join('|')
}
