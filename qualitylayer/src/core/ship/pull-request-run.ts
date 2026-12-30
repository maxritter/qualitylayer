import type { Ctx } from "../../ctx.ts"
import { type ProgramRun, runProgram } from "../run-program.ts"
import { bitbucketPlace, readByGh } from "./pr-address.ts"

const GH_TIMEOUT_MS = 30_000

/** Run a command in the checkout; null when the program is not installed. */
export async function run(
  ctx: Ctx,
  cwd: string,
  cmd: string[],
  timeoutMs = GH_TIMEOUT_MS,
): Promise<ProgramRun | null> {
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
    timeoutMs,
  })
}

const installed = (ctx: Ctx, program: string): boolean =>
  Bun.which(program, { PATH: ctx.env.get("PATH") ?? "" }) !== null

export const ghInstalled = (ctx: Ctx): boolean => installed(ctx, "gh")

/** Whether the request at this address can be read here: GitHub's with `gh`, Bitbucket Data Center's with `bkt`. */
export const readHere = (ctx: Ctx, url: string): boolean =>
  readByGh(url) ? ghInstalled(ctx) : bitbucketPlace(url) !== null && installed(ctx, "bkt")

/** Whether any request can be read here at all. */
export const readsAny = (ctx: Ctx): boolean => ghInstalled(ctx) || installed(ctx, "bkt")
