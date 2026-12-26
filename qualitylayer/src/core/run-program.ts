// One program (`gh`, `bkt`, a ticket tool, a push) run to its end and answered with what it printed.

import { stopOwnedSubprocess } from "./platform.ts"
import { LAST_OUTPUT_MS } from "./probe.ts"

export type ProgramRun = { code: number; stdout: string; stderr: string }

/** A pipe's text, and the means to stop waiting for more of it. */
function pipeText(pipe: ReadableStream<Uint8Array>) {
  const reader = pipe.getReader()
  const chunks: Uint8Array[] = []
  const read = async () => {
    for (let part = await reader.read(); !part.done; part = await reader.read())
      chunks.push(part.value)
    return new TextDecoder().decode(Buffer.concat(chunks))
  }
  return { text: read(), letGo: () => void reader.cancel().catch(() => {}) }
}

/**
 * Runs `argv` with its input closed and stops it after `timeoutMs`. Once it has ended, its output is
 * waited for `LAST_OUTPUT_MS` longer: a program it left running can hold the pipes open for good.
 */
export async function runProgram(
  argv: string[],
  options: { cwd: string; env?: Record<string, string>; timeoutMs: number },
): Promise<ProgramRun> {
  const proc = Bun.spawn(argv, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })
  const timer = setTimeout(() => {
    stopOwnedSubprocess(proc).catch(() => {})
  }, options.timeoutMs)
  const out = pipeText(proc.stdout)
  const err = pipeText(proc.stderr)
  let last: ReturnType<typeof setTimeout> | undefined
  const ended = proc.exited.then((code) => {
    clearTimeout(timer)
    last = setTimeout(() => {
      out.letGo()
      err.letGo()
    }, LAST_OUTPUT_MS)
    return code
  })
  try {
    const [code, stdout, stderr] = await Promise.all([ended, out.text, err.text])
    return { code, stdout, stderr }
  } finally {
    clearTimeout(last)
  }
}
