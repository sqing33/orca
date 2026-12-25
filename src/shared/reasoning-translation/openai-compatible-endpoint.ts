const CHAT_COMPLETIONS_PATH = '/chat/completions'

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return host === 'localhost' || host === '127.0.0.1' || host === '::1'
}

/** Normalize an OpenAI-compatible base URL or full chat-completions URL. */
export function openAiCompatibleChatUrl(baseUrl: string): string {
  let url: URL
  try {
    url = new URL(baseUrl.trim())
  } catch {
    throw new Error('Enter a full base URL, such as http://127.0.0.1:11434/v1')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('The base URL must start with https:// or http://')
  }
  if (url.username || url.password) {
    throw new Error('Put the key in the API key field, not in the base URL')
  }
  if (url.search || url.hash) {
    throw new Error('The base URL must not include a query string or fragment')
  }
  if (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) {
    throw new Error('Use https:// for a remote translation endpoint, or http:// for localhost')
  }
  let pathname = url.pathname
  let end = pathname.length
  while (end > 0 && pathname[end - 1] === '/') {
    end--
  }
  pathname = pathname.slice(0, end)
  url.pathname = pathname.endsWith(CHAT_COMPLETIONS_PATH)
    ? pathname
    : `${pathname}${CHAT_COMPLETIONS_PATH}`
  return url.toString()
}

export function isSameOpenAiCompatibleChatEndpoint(savedBaseUrl: string, baseUrl: string): boolean {
  try {
    return openAiCompatibleChatUrl(savedBaseUrl) === openAiCompatibleChatUrl(baseUrl)
  } catch {
    return false
  }
}
