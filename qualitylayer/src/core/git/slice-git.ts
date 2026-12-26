// The git calls a slice's commit makes: one place that runs git with literal pathspecs, so the
// commit itself (slice-commit.ts) and the placing of a checked commit on a moved HEAD
// (slice-land.ts) read and write the repository the same way.

import { gitProgram } from "../git-program.ts"

export type Run = { code: number; out: Uint8Array; text: string; stderr: string }

export async function git(
  cwd: string,
  args: string[],
  options: {
    env?: Record<string, string | undefined>
    input?: Uint8Array | string
    /** Paths as git's pathspecs, for the commands that refuse literal ones (`check-ignore`). */
    pathspecs?: boolean
  } = {},
): Promise<Run> {
  try {
    const literal = options.pathspecs === true ? [] : ["--literal-pathspecs"]
    const env = { ...process.env, ...options.env }
    const proc = Bun.spawn([gitProgram(env), ...literal, ...args], {
      cwd,
      env,
      stdin: options.input === undefined ? "ignore" : Buffer.from(options.input),
      stdout: "pipe",
      stderr: "pipe",
    })
    const [out, stderr, code] = await Promise.all([
      new Response(proc.stdout).arrayBuffer(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    const bytes = new Uint8Array(out)
    return { code, out: bytes, text: new TextDecoder().decode(bytes), stderr }
  } catch (cause) {
    return { code: 127, out: new Uint8Array(), text: "", stderr: String(cause) }
  }
}

export type Entry = { mode: string; sha: string }
