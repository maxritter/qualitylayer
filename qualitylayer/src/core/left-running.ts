// A command that ended but left a program behind which still holds its output: the command's own
// exit code is its result, and what it left is ended with its process group.

import { killProcessTree, settlesWithin } from "./platform-process.ts"
import { LAST_OUTPUT_MS } from "./probe.ts"

/** What became of a program an ended command left behind: a session of its own is out of reach. */
export type LeftRunning = "stopped" | "running"

export const leftRunningWords = (left: LeftRunning): string =>
  left === "stopped"
    ? "It left a program running, which QualityLayer stopped."
    : "It left a program running that QualityLayer could not stop."

/**
 * For a command that has ended: lets its output (`drained`) finish, and when something still holds
 * it, ends the command's group. `letGo` stops reading what even that did not close.
 */
export async function endLeftRunning(
  pid: number,
  drained: Promise<unknown>,
  letGo: () => void,
): Promise<LeftRunning | undefined> {
  if (await settlesWithin(drained, LAST_OUTPUT_MS)) return undefined
  let stopped = true
  try {
    killProcessTree(pid)
  } catch {
    stopped = false
  }
  // Without a group left, this was only the last output coming in slowly.
  if (await settlesWithin(drained, LAST_OUTPUT_MS)) return stopped ? "stopped" : undefined
  letGo()
  return "running"
}

/** The programs ended commands left behind, each beside its command's own result. */
export const leftRunningLines = (
  results: readonly { command: string; passed: boolean; leftRunning?: LeftRunning }[],
): string[] =>
  results.flatMap(({ command, passed, leftRunning }) =>
    leftRunning === undefined
      ? []
      : `\`${command}\` ${passed ? "passed" : "failed"}. ${leftRunningWords(leftRunning)}`,
  )
