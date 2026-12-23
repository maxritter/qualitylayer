// Newline-delimited JSON-RPC line reading for `memory mcp`.

import { mcpFailure } from "./memory-mcp-protocol.ts"

const LINE_MAX = 1024 * 1024

export type McpLineState = { pending: string; skipping: boolean }

export const newMcpLineState = (): McpLineState => ({ pending: "", skipping: false })

/**
 * Adds `text` to the stream and hands each complete line to `handle` in order. A line over the
 * limit gets one "Line too long" error and the rest of it is dropped; the lines before and after it
 * in the same chunk are still read.
 */
export function consumeMcpChunk(
  state: McpLineState,
  text: string,
  enqueue: (task: () => Promise<void> | void) => void,
  handle: (line: string) => Promise<void>,
  reply: (message: object) => void,
): void {
  state.pending += text
  for (let at = state.pending.indexOf("\n"); at !== -1; at = state.pending.indexOf("\n")) {
    const line = state.pending.slice(0, at)
    state.pending = state.pending.slice(at + 1)
    if (state.skipping) state.skipping = false
    else enqueue(() => handle(line))
  }
  if (state.pending.length > LINE_MAX) {
    // A line this long is no request: say so once, then drop the rest of it.
    state.pending = ""
    if (!state.skipping) enqueue(() => reply(mcpFailure(null, -32600, "Line too long")))
    state.skipping = true
  }
}

/** The unfinished last line once the input ends, unless it is the tail of an overlong one. */
export const finalMcpLine = (state: McpLineState): string | null =>
  state.pending.trim() && !state.skipping ? state.pending : null
