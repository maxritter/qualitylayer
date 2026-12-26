// `artifact share`, `plan share` and `verify share`: the App's Share, by command. A link cannot be
// taken back, so what looks like a key stops the command before anything is sent.

import { quotedBlock } from "../../core/quoted.ts"
import { newPassword } from "../../core/share/new-password.ts"
import type { ShareContents, ShareState } from "../../core/share/types.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { ShareTarget } from "../../server/share-page.ts"
import type { ArtifactFlags } from "./artifact-shared.ts"
import { stdinBytes } from "./next.ts"
import { requireTask } from "./shared.ts"

const OPTIONS = "[--password | --password-stdin] [--anyway]"
const WHAT =
  "makes a link anyone can open, stored by ShipStatic for a few days; --password makes one up and prints it. Share only when the person asked for it: a link cannot be taken back"

export const ARTIFACT_SHARE_USAGE = `qualitylayer artifact share <name> [--project] [--task <slug>] ${OPTIONS} (${WHAT})`
export const documentShareUsage = (step: "plan" | "verify"): string =>
  `qualitylayer ${step} share ${OPTIONS} [--task <task>] (${WHAT})`

export const SHARE_FLAGS = ["project", "password", "password-stdin", "anyway"] as const

/** Never read from the command line, where other programs and the shell's history see it. */
async function passwordOf(
  flags: ArtifactFlags,
  readStdin: () => Promise<Uint8Array>,
): Promise<Result<string | undefined>> {
  if (flags.password === undefined && flags["password-stdin"] === undefined) return ok(undefined)
  if (flags["password-stdin"] === undefined) return ok(newPassword())
  const given = new TextDecoder().decode(await readStdin()).replace(/\r?\n$/, "")
  return given === ""
    ? err({ code: "bad_args", message: "Pipe the password into the command for --password-stdin." })
    : ok(given)
}

const count = (number: number, one: string) => `${number} ${one}${number === 1 ? "" : "s"}`

export function holdsWords(contents: ShareContents): string {
  const { pages, files, designs, variations, notes, comments } = contents
  return [
    count(pages.length, "page"),
    files > 1 ? count(files, "source file") : "",
    designs.length > 0 ? count(designs.length, "design") : "",
    variations > 0 ? count(variations, "variation") : "",
    notes > 0 ? count(notes, "note") : "",
    comments > 0 ? count(comments, "open comment") : "",
  ]
    .filter(Boolean)
    .join(", ")
}

/** A warning names a file of the page, and that name can be someone else's. */
export const warningWords = ({ received }: ShareState, warning: string): string =>
  received ? quotedBlock(warning) : warning

export async function shareTarget(
  ctx: Ctx,
  target: ShareTarget,
  flags: ArtifactFlags,
  readStdin: () => Promise<Uint8Array> = stdinBytes,
): Promise<Result<unknown>> {
  const { sharePage, shareState } = await import("../../server/share.ts")
  const password = await passwordOf(flags, readStdin)
  if (!password.ok) return password
  const state = await shareState(ctx, target)
  if (!state.ok) return state
  const told = (words: string) => warningWords(state.data, words)
  if (state.data.warning !== undefined && flags.anyway === undefined)
    return err({
      code: "bad_args",
      message: `Nothing was shared. ${told(state.data.warning)} Add --anyway to share it as it is.`,
    })
  const shared = await sharePage(
    ctx,
    target,
    password.data === undefined ? {} : { password: password.data },
  )
  if (!shared.ok) return shared
  const { link, round, contents } = shared.data
  const warning = [shared.data.warning, shared.data.note].filter(Boolean).join(" ")
  return ok({
    url: link.url,
    ends: new Date(link.ends).toISOString(),
    ...(flags.password === undefined || link.password === undefined
      ? {}
      : { password: link.password }),
    version: round,
    holds: holdsWords(contents),
    ...(warning ? { warning: told(warning) } : {}),
    message: `Anyone with the link${link.password ? " and the password" : ""} can read it until it ends. It reads in any browser; QualityLayer opens it with \`qualitylayer open-shared\`. To keep it longer, use Share in the App.`,
  })
}

export async function documentShareCmd(
  ctx: Ctx,
  step: "plan" | "verify",
  rest: string[],
): Promise<Result<unknown>> {
  const known = new Set(["--password", "--password-stdin", "--anyway"])
  if (rest.some((arg) => !known.has(arg)))
    return err({ code: "bad_args", message: `usage: ${documentShareUsage(step)}` })
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const { targetOfStop } = await import("../../server/share-target.ts")
  const target = await targetOfStop(ctx, task.data, step)
  const flags = Object.fromEntries(rest.map((arg) => [arg.slice(2), true as const]))
  return target.ok ? shareTarget(ctx, target.data, flags) : target
}
