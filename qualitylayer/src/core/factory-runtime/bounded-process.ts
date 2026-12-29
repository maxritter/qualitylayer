// One check's process: a group of its own, bounded in time and output, ended as a group.

import type { Ctx } from "../../ctx.ts"
import { MAX_CHECK_OUTPUT_BYTES } from "../factory/components/result.ts"
import { endLeftRunning, leftRunningWords } from "../left-running.ts"

const KILL_GRACE_MS = 1500

async function killProcessGroup(pid: number): Promise<void> {
  if (pid <= 0) return
  if (process.platform === "win32") {
    try {
      process.kill(pid, "SIGTERM")
    } catch {
      // already gone
    }
    return
  }
  try {
    process.kill(-pid, "SIGTERM")
  } catch {
    try {
      process.kill(pid, "SIGTERM")
    } catch {
      return
    }
  }
  await new Promise((resolve) => setTimeout(resolve, KILL_GRACE_MS))
  try {
    process.kill(-pid, "SIGKILL")
  } catch {
    try {
      process.kill(pid, "SIGKILL")
    } catch {
      // already terminated
    }
  }
}

async function readBoundedStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
  onOverflow: () => void,
): Promise<{ text: string; bytes: number; exceeded: boolean }> {
  const chunks: Uint8Array[] = []
  let bytes = 0
  let exceeded = false
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.length
      if (bytes > maxBytes) {
        exceeded = true
        const allowed = Math.max(0, maxBytes - (bytes - chunk.value.length))
        if (allowed > 0) chunks.push(chunk.value.subarray(0, allowed))
        onOverflow()
        await reader.cancel().catch(() => {})
        break
      }
      chunks.push(chunk.value)
    }
  } catch {
    // Stream closed on abort/kill.
  } finally {
    reader.releaseLock()
  }
  return {
    text: Buffer.concat(chunks).toString("utf8"),
    bytes,
    exceeded,
  }
}

export type Ran = {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
  outputExceeded: boolean
}

/**
 * Start the process, bound its time and output, and wait for it. Its last word is a shell's to read, unless
 * `shell` is false.
 */
export async function runBounded(
  ctx: Pick<Ctx, "env">,
  argv: string[],
  options: {
    cwd: string
    env: Record<string, string>
    timeoutMs: number
    signal?: AbortSignal
    shell?: boolean
  },
): Promise<Ran> {
  // Here and nowhere before: a parameter or a placeholder may bring a path of its own.
  const words = ctx.env.command?.(argv, options.shell !== false) ?? argv
  const proc = Bun.spawn(words, {
    cwd: options.cwd,
    env: options.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    detached: process.platform !== "win32",
    // `cmd` reads its command as it is written: no second round of quotes.
    windowsVerbatimArguments: process.platform === "win32",
  })
  let timedOut = false
  let outputExceeded = false
  const readers = { stdout: proc.stdout.getReader(), stderr: proc.stderr.getReader() }
  const letGo = () => {
    for (const reader of Object.values(readers)) reader.cancel().catch(() => {})
  }
  // Something the check left in a session of its own can hold the output open for good.
  const end = async () => {
    await killProcessGroup(proc.pid)
    letGo()
  }
  const stop = () => {
    timedOut = true
    void end()
  }
  const overflow = () => {
    outputExceeded = true
    void end()
  }
  if (options.signal?.aborted) stop()
  else options.signal?.addEventListener("abort", stop, { once: true })
  const timer = setTimeout(stop, options.timeoutMs)
  try {
    const drained = Promise.all([
      readBoundedStream(readers.stdout, MAX_CHECK_OUTPUT_BYTES, overflow),
      readBoundedStream(readers.stderr, MAX_CHECK_OUTPUT_BYTES, overflow),
    ])
    const exitCode = await proc.exited
    clearTimeout(timer)
    const left = timedOut ? undefined : await endLeftRunning(proc.pid, drained, letGo)
    const [stdout, stderr] = await drained
    return {
      stdout: stdout.text,
      stderr: left ? `${stderr.text}\n${leftRunningWords(left)}\n` : stderr.text,
      exitCode,
      timedOut,
      outputExceeded: outputExceeded || stdout.bytes + stderr.bytes > MAX_CHECK_OUTPUT_BYTES,
    }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", stop)
  }
}
