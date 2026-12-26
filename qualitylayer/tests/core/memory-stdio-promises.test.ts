import { afterEach, expect, spyOn, test } from "bun:test"
import { MemoryStdio } from "../../src/memory-engine/stdio.ts"

const restores: (() => void)[] = []
const streams: MemoryStdio[] = []
afterEach(async () => {
  await Promise.all(
    streams.splice(0).map(async (stream) => {
      stream.abort()
      await stream.close()
    }),
  )
  for (const restore of restores.splice(0).reverse()) restore()
})

function fixture(timeout = 100) {
  let exitCode: number | null = null
  let exited!: (code: number) => void
  let output!: ReadableStreamDefaultController<Uint8Array>
  const child = {
    stdin: {
      write: (_line: string): number | Promise<number> => 0,
      flush: (): number | Promise<number> => 0,
      end: (): number | Promise<number> => {
        child.kill()
        return 0
      },
    },
    stdout: new ReadableStream<Uint8Array>({
      start(controller) {
        output = controller
      },
    }),
    exited: new Promise<number>((resolve) => {
      exited = resolve
    }),
    get exitCode() {
      return exitCode
    },
    kill() {
      if (exitCode !== null) return
      exitCode = 0
      output.close()
      exited(0)
    },
  }
  const spawn = spyOn(Bun, "spawn").mockImplementation((() => child) as unknown as typeof Bun.spawn)
  restores.push(() => spawn.mockRestore())
  const stream = MemoryStdio.start("fixture", "/unused", "/unused", "project", timeout)
  streams.push(stream)
  return { child, stream, output }
}

test("a rejected pending write rejects its RPC and reaps the child even when flush succeeds", async () => {
  const { child, stream } = fixture()
  child.stdin.write = () => Promise.reject(new Error("write failed"))

  await expect(stream.initialize("test")).rejects.toThrow("input closed")
  expect(child.exitCode).toBe(0)
  await stream.close()
})

test("a pending write does not defer RPC response processing", async () => {
  const { child, stream, output } = fixture()
  const finishWrites: ((bytes: number) => void)[] = []
  child.stdin.write = () =>
    new Promise<number>((resolve) => {
      finishWrites.push(resolve)
    })
  child.stdin.flush = () => {
    output.enqueue(
      new TextEncoder().encode(
        `${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { serverInfo: { version: "test" } } })}\n`,
      ),
    )
    return 0
  }

  await stream.initialize("test")
  for (const finish of finishWrites) finish(1)
  await stream.close()
})

test("a rejected end is observed and kills the child without waiting for the close deadline", async () => {
  const { child, stream } = fixture(10_000)
  child.stdin.end = () => Promise.reject(new Error("end failed"))
  await stream.close()

  expect(child.exitCode).toBe(0)
})

test("the close deadline can terminate a child while end is still pending", async () => {
  const { child, stream } = fixture(10_000)
  child.stdin.end = () => child.exited

  await stream.close()

  expect(child.exitCode).toBe(0)
})
