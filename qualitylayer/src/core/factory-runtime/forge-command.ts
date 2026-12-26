// Running a forge's own command line (`gh`, `bkt`).

import { type ProgramRun, runProgram } from "../run-program.ts"

export type ForgeKind = "github" | "bitbucket"

export type CommandRunner = (cwd: string, argv: readonly string[]) => Promise<ProgramRun | null>

export async function defaultCommandRunner(
  cwd: string,
  argv: readonly string[],
): Promise<ProgramRun | null> {
  try {
    return await runProgram([...argv], { cwd, timeoutMs: 30_000 })
  } catch {
    return null
  }
}
