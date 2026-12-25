/** Bounded LRU for settled reasoning translations; memory-only by default. */
export class ReasoningTranslationCache {
  private readonly entries = new Map<string, { translated: string; size: number }>()
  private totalSize = 0

  constructor(
    private readonly maxEntries = 200,
    private readonly maxChars = 1_000_000
  ) {}

  get(key: string): string | null {
    const entry = this.entries.get(key)
    if (entry === undefined) {
      return null
    }
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.translated
  }

  set(key: string, translated: string): void {
    if (!translated) {
      return
    }
    const size = key.length + translated.length
    if (size > this.maxChars) {
      return
    }
    const previous = this.entries.get(key)
    if (previous !== undefined) {
      this.totalSize -= previous.size
      this.entries.delete(key)
    }
    this.entries.set(key, { translated, size })
    this.totalSize += size
    this.trim()
  }

  clear(): void {
    this.entries.clear()
    this.totalSize = 0
  }

  get size(): number {
    return this.entries.size
  }

  private trim(): void {
    while (this.entries.size > this.maxEntries || this.totalSize > this.maxChars) {
      const oldest = this.entries.entries().next().value
      if (oldest === undefined) {
        return
      }
      this.entries.delete(oldest[0])
      this.totalSize -= oldest[1].size
    }
  }
}
