const configChanged = new EventTarget()

export function notifyReasoningTranslationConfigChanged(): void {
  configChanged.dispatchEvent(new Event('change'))
}

export function subscribeReasoningTranslationConfigChanged(listener: () => void): () => void {
  configChanged.addEventListener('change', listener)
  return () => configChanged.removeEventListener('change', listener)
}
