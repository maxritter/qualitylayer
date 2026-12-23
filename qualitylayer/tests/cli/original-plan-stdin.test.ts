import { expect, test } from "bun:test"
import { readPlanStdin } from "../../src/cli/commands/next.ts"
import { checkOriginal, ORIGINAL_MAX_BYTES } from "../../src/core/task/adoption.ts"

test("original-plan stdin preserves exact bytes through split UTF-8, BOM and CRLF at the limit", async () => {
  const prefix = new TextEncoder().encode("\ufeff# Café plan\r\n")
  for (const size of [prefix.length + 2, ORIGINAL_MAX_BYTES]) {
    const input = new Uint8Array(size).fill(0x78)
    input.set(prefix)
    input.set([13, 10], size - 2)
    let at = 0,
      cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const end = Math.min(input.length, at === 0 ? 2 : at + 65_537)
        if (at === input.length) controller.close()
        else controller.enqueue(input.slice(at, end))
        at = end
      },
      cancel() {
        cancelled = true
      },
    })
    const result = await readPlanStdin(stream)
    expect(result.byteLength).toBe(size)
    expect(Buffer.compare(result, input)).toBe(0)
    expect(checkOriginal(result).ok).toBe(true)
    expect(cancelled).toBe(false)
    expect(stream.locked).toBe(false)
  }
})

test("over-limit stdin is refused and cancelled before an open producer closes", async () => {
  let cancelled = false,
    pulls = 0
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls++
      if (pulls === 1) controller.enqueue(new Uint8Array(ORIGINAL_MAX_BYTES))
      else if (pulls === 2) controller.enqueue(new Uint8Array([0x61]))
    },
    cancel() {
      cancelled = true
      return new Promise<void>(() => {})
    },
  })
  await expect(readPlanStdin(stream)).rejects.toThrow("at most 512 KB")
  expect(cancelled).toBe(true)
  expect(pulls).toBeLessThanOrEqual(3)
  expect(stream.locked).toBe(false)
})
