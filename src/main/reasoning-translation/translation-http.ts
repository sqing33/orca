import type { MainHttpFetchInit } from '../network/http-client'

export type TranslationTimeout = {
  signal: AbortSignal
  timedOut: () => boolean
  cleanup: () => void
}

export function translationTimeout(
  signal: AbortSignal | undefined,
  timeoutMs: number
): TranslationTimeout {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onAbort = () => controller.abort()
  if (signal !== undefined) {
    if (signal.aborted) {
      controller.abort()
    } else {
      signal.addEventListener('abort', onAbort, { once: true })
    }
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }
}

export function translationFetchInit(args: {
  method: 'GET' | 'POST'
  headers: Record<string, string>
  body?: string
  signal: AbortSignal
  beforeSend?: () => void
}): MainHttpFetchInit {
  return {
    method: args.method,
    credentials: 'omit',
    redirect: 'error',
    headers: args.headers,
    body: args.body,
    signal: args.signal,
    beforeSend: args.beforeSend
  }
}
