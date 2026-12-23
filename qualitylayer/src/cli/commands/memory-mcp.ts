// `qualitylayer memory mcp`: Memory tools over standard input and output as newline-
// delimited JSON-RPC (the Model Context Protocol's stdio transport). It answers initialize, ping,
// tools/list and tools/call, and exits when its input closes. Nothing here polls or waits: an idle
// server holds no timer, and its service opens on the first call.

import type { Ctx } from "../../ctx.ts"
import { memoryService } from "../../memory-runtime.ts"
import { consumeMcpChunk, finalMcpLine, newMcpLineState } from "./mcp-lines.ts"
import { handleMcpLine, type MemoryMcpService } from "./memory-mcp-protocol.ts"

/**
 * Serves lines from `input` until it ends, writing one JSON line per reply with `write`. Requests
 * run one after another, in the order they came; a line that is not a request gets an error and the
 * next line is read as usual.
 */
export async function serveMemoryMcp(
  ctx: Ctx,
  input: AsyncIterable<string | Uint8Array>,
  write: (line: string) => void,
  open: () => MemoryMcpService = () => memoryService(ctx),
): Promise<void> {
  // One service for the server's life keeps the loaded embedder; each call gets it with close muted.
  let shared: MemoryMcpService | undefined
  const make = (): MemoryMcpService => {
    shared ??= open()
    return { ...shared, close: async () => {} }
  }
  const reply = (message: object) => write(JSON.stringify(message))
  const handle = (line: string) => handleMcpLine(ctx, line, make, reply)

  const decoder = new TextDecoder()
  const state = newMcpLineState()
  let queue: Promise<void> = Promise.resolve()
  const enqueue = (task: () => Promise<void> | void) => {
    queue = queue.then(task)
  }
  for await (const chunk of input) {
    const text = typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true })
    consumeMcpChunk(state, text, enqueue, handle, reply)
  }
  const last = finalMcpLine(state)
  if (last !== null) enqueue(() => handle(last))
  await queue
  await shared?.close()
}

/** The command: standard input in, standard output out; the exit code is 0 once the input closes. */
export async function memoryMcpCmd(ctx: Ctx): Promise<number> {
  await serveMemoryMcp(ctx, process.stdin, (line) => {
    process.stdout.write(`${line}\n`)
  })
  return 0
}
