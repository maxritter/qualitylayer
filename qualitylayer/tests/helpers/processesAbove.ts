// Who runs a command in a test that calls it in this process. The system would name whatever started
// the tests (an agent, a shell, CI), so the context says it instead: one agent process, the one its
// environment names, or none for a person's own terminal.

import { detectAgent } from "../../src/core/agents/detect.ts"
import type { Ctx } from "../../src/ctx.ts"

/** Not a process that runs. */
const AGENT_PID = 900_001

export function underItsAgent(ctx: Ctx): Ctx {
  return Object.assign(ctx, {
    processesAbove: () => {
      const agent = detectAgent(ctx.env, () => null)
      return [
        { pid: AGENT_PID + 1, agent: null },
        ...(agent === "unknown" ? [] : [{ pid: AGENT_PID, agent }]),
      ]
    },
  })
}

/** Runs `action` with a terminal on standard input, as a person's own shell has one. */
export async function atTerminal<T>(action: () => Promise<T>): Promise<T> {
  const before = Object.getOwnPropertyDescriptor(process.stdin, "isTTY")
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true })
  try {
    return await action()
  } finally {
    if (before) Object.defineProperty(process.stdin, "isTTY", before)
    else Reflect.deleteProperty(process.stdin, "isTTY")
  }
}
