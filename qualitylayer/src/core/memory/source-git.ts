import { gitProgram } from "../git-program.ts"
import { endWithThisProcess, killProcessTree, windows } from "../platform.ts"

async function readOutput(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maximum: number,
  stop: () => void,
) {
  const chunks: Uint8Array[] = []
  let size = 0,
    full = false
  for (;;) {
    const part = await reader.read()
    if (part.done) break
    const room = maximum - size
    if (part.value.byteLength > room) {
      chunks.push(part.value.subarray(0, room))
      full = true
      stop()
      await reader.cancel().catch(() => {})
      break
    }
    chunks.push(part.value)
    size += part.value.byteLength
  }
  return { chunks, full }
}

export const SOURCES_BOUND = { ms: 2000, bytes: 4 * 1024 * 1024 }
/** More distinct paths or check points than this are not looked up at once. */

export type GitRead =
  | { ok: true; stdout: string; complete: boolean }
  | { ok: false; reason: string }
/** Runs one Git command in `root` within the bounds; the service is handed another in tests. */
export type GitReader = (root: string, args: string[], input?: string) => Promise<GitRead>

/**
 * Runs `command` and reads its output until it ends, `bound.ms` passes or `bound.bytes` arrive,
 * killing the child at either bound. Output cut at the byte bound is kept as incomplete.
 */
export async function boundedRun(
  command: string[],
  cwd: string,
  bound: { ms: number; bytes: number } = SOURCES_BOUND,
  input?: string,
): Promise<GitRead> {
  let child: ReturnType<typeof Bun.spawn<"pipe" | "ignore", "pipe", "ignore">>
  try {
    child = Bun.spawn(command, {
      cwd,
      env: process.env,
      stdin: input === undefined ? "ignore" : "pipe",
      stdout: "pipe",
      stderr: "ignore",
      detached: !windows,
      windowsHide: true,
    })
  } catch {
    return { ok: false, reason: "Git could not start." }
  }
  const reader = child.stdout.getReader()
  const stop = () => {
    try {
      killProcessTree(child.pid)
    } catch {
      child.kill("SIGKILL")
    }
    void reader.cancel().catch(() => {})
  }
  const forget = endWithThisProcess({ kill: stop })
  let late = false
  const timer = setTimeout(() => {
    late = true
    stop()
  }, bound.ms)
  const sink = child.stdin
  const inputWritten = (async () => {
    if (input !== undefined && sink && typeof sink !== "number") {
      await sink.write(input)
      await sink.end()
    }
  })().then(
    () => true,
    () => false,
  )
  try {
    const { chunks, full } = await readOutput(reader, bound.bytes, stop)
    const code = await child.exited
    if (late) return { ok: false, reason: `Git took longer than ${bound.ms / 1000} seconds.` }
    if (!(await inputWritten)) return { ok: false, reason: "Git could not read its input." }
    if (!full && code !== 0) return { ok: false, reason: "Git could not read this history." }
    return { ok: true, stdout: new TextDecoder().decode(Buffer.concat(chunks)), complete: !full }
  } finally {
    clearTimeout(timer)
    forget()
    reader.releaseLock()
  }
}

export const gitReader: GitReader = (root, args, input) =>
  boundedRun(
    [gitProgram(), "--no-optional-locks", "--literal-pathspecs", ...args],
    root,
    SOURCES_BOUND,
    input,
  )
