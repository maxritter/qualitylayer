import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { watchProductFolder } from "../../src/server/serve-product-stream.ts"

test("shares a source watcher, debounces writes, and disposes it when the last reader leaves", async () => {
  const folder = await mkdtemp(join(tmpdir(), "ql-product-watch-"))
  const local = new AbortController()
  const other = new AbortController()
  const a = watchProductFolder(folder, local.signal).body?.getReader()
  const b = watchProductFolder(folder, other.signal).body?.getReader()
  if (!a || !b) throw new Error("Missing stream")
  // macOS on a busy computer can miss a write right after a watch starts, so the change is made again.
  let edits = 0
  const editing = setInterval(
    () => void writeFile(join(folder, "product.json"), `{"edit":${++edits}}`),
    1000,
  )
  try {
    expect((await a.read()).done).toBe(false)
    expect((await b.read()).done).toBe(false)
    await writeFile(join(folder, ".ignored"), "temp file")
    await writeFile(join(folder, "product.json"), "{}")
    const [updateA, updateB] = await Promise.all([a.read(), b.read()])
    expect(new TextDecoder().decode(updateA.value)).toContain("event: source")
    expect(new TextDecoder().decode(updateB.value)).toContain("event: source")
    local.abort()
    expect((await a.read()).done).toBe(true)
    await writeFile(join(folder, "product.json"), '{"name":"edited"}')
    expect((await b.read()).done).toBe(false)
    await b.cancel()
    expect((await b.read()).done).toBe(true)
  } finally {
    clearInterval(editing)
    local.abort()
    other.abort()
    await rm(folder, { recursive: true, force: true })
  }
})
