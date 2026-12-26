import type { Ctx } from "../../ctx.ts"
import { type ProgramRun, runProgram } from "../run-program.ts"

const GH_TIMEOUT_MS = 30_000

/** Run a command in the checkout; null when the program is not installed. */
export async function run(ctx: Ctx, cwd: string, cmd: string[]): Promise<ProgramRun | null> {
  const path = ctx.env.get("PATH") ?? ""
  const program = Bun.which(cmd[0] as string, { PATH: path })
  if (program === null) return null
  return runProgram([program, ...cmd.slice(1)], {
    cwd,
    env: {
      ...Object.fromEntries(
        Object.keys(process.env).flatMap((key) => {
          const value = ctx.env.get(key)
          return value === undefined ? [] : [[key, value]]
        }),
      ),
      PATH: path,
      HOME: ctx.env.get("HOME") ?? "",
      GH_PROMPT_DISABLED: "1",
    },
    timeoutMs: GH_TIMEOUT_MS,
  })
}

export const ghInstalled = (ctx: Ctx): boolean =>
  Bun.which("gh", { PATH: ctx.env.get("PATH") ?? "" }) !== null
