const budget = 40 * 1024 * 1024

function decodedBytes(src: string) {
  const prefix = "data:image/png;base64,"
  if (!src.startsWith(prefix)) return 4_000_000
  try {
    const header = Uint8Array.from(atob(src.slice(prefix.length, prefix.length + 32)), (c) =>
      c.charCodeAt(0),
    )
    const data = new DataView(header.buffer)
    return 4 * data.getUint32(16) * data.getUint32(20)
  } catch {
    return budget + 1
  }
}

/** Retain recently visible pictures by decoded pixels, independent of how well they compress. */
export class PictureCache {
  private readonly images = new Map<string, { src: string; bytes: number }>()
  private size = 0
  clear() {
    this.images.clear()
    this.size = 0
  }
  peek(key: string) {
    return this.images.get(key)?.src
  }
  read(key: string) {
    const value = this.images.get(key)
    if (!value) return
    this.images.delete(key)
    this.images.set(key, value)
    return value.src
  }
  store(key: string, src: string) {
    const bytes = decodedBytes(src)
    if (!bytes || bytes > budget) return
    this.size -= this.images.get(key)?.bytes ?? 0
    this.images.delete(key)
    this.images.set(key, { src, bytes })
    this.size += bytes
    while (this.size > budget || this.images.size > 200) {
      const oldest = this.images.entries().next().value
      if (!oldest) break
      this.size -= oldest[1].bytes
      this.images.delete(oldest[0])
    }
  }
}
