// `artifact share`, `plan share` and `verify share`: the App's Share, by command. Whoever opened a link
// has seen the page, so what looks like a key stops the command before anything is sent.

import { quotedBlock } from "../../core/quoted.ts"
import { linkId } from "../../core/share/link.ts"
import { newPassword } from "../../core/share/new-password.ts"
import type { ShareContents, ShareLink, ShareState } from "../../core/share/types.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { ShareAsk } from "../../server/share.ts"
import type { ShareTarget } from "../../server/share-page.ts"
import type { ArtifactFlags } from "./artifact-shared.ts"
import { stdinBytes } from "./next.ts"
import { requireTask, strictArgs } from "./shared.ts"

const OPTIONS = "[--password | --password-stdin] [--days <1-365> | --no-end] [--anyway]"
const WHAT =
  "makes a link anyone can open, stored by ShipStatic; --password makes one up and prints it. Without the person's ShipStatic key (`share key`) it ends after about three days and nobody can delete it sooner. With the key it works for 7 days, --days or --no-end, and `share delete` deletes it. Share only when the person asked for it"

export const ARTIFACT_SHARE_USAGE = `qualitylayer artifact share <name> [--project] [--task <slug>] ${OPTIONS} (${WHAT})`
export const documentShareUsage = (step: "plan" | "verify"): string =>
  `qualitylayer ${step} share ${OPTIONS} [--task <task>] (${WHAT})`

export const SHARE_FLAGS = [
  "project",
  "password",
  "password-stdin",
  "days",
  "no-end",
  "anyway",
] as const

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

/** How long the link works, where the command says so. */
function daysOf(flags: ArtifactFlags): Result<{ days?: number | null }> {
  const { days, "no-end": noEnd } = flags
  if (noEnd !== undefined && days === undefined) return ok({ days: null })
  if (days === undefined) return ok({})
  return noEnd === undefined && typeof days === "string" && /^[1-9]\d{0,2}$/.test(days)
    ? ok({ days: Number(days) })
    : err({ code: "bad_args", message: "Use --days <1-365> or --no-end." })
}

/** What the link is asked to be. */
async function askedOf(
  flags: ArtifactFlags,
  readStdin: () => Promise<Uint8Array>,
): Promise<Result<{ password?: string; days?: number | null }>> {
  const password = await passwordOf(flags, readStdin)
  if (!password.ok) return password
  const days = daysOf(flags)
  if (!days.ok || password.data === undefined) return days
  return ok({ ...days.data, password: password.data })
}

/** With `--anyway` the person has answered for the page as it is now, so a likely key is confirmed. */
async function sharedAnyway(ctx: Ctx, target: ShareTarget, asked: ShareAsk, anyway: boolean) {
  const { sharePage } = await import("../../server/share.ts")
  const shared = await sharePage(ctx, target, asked)
  if (shared.ok || !anyway || shared.error.code !== "share_refused") return shared
  const { reason, confirm } = shared.error
  return reason === "secret" && confirm ? sharePage(ctx, target, { ...asked, confirm }) : shared
}

/** What the person can do with the link later. */
function laterWords({
  link,
  earlier,
  staleComments,
  omitted = [],
}: ShareState & { link: ShareLink }): string {
  return [
    link.deletable
      ? `\`qualitylayer share delete ${linkId(link.url)}\` deletes it.`
      : "It ends by itself and cannot be deleted sooner; a ShipStatic key (`qualitylayer share key`) allows that for later links.",
    earlier > 0
      ? `${count(earlier, "earlier link")} of this page still ${earlier === 1 ? "works" : "work"}.`
      : "",
    omitted.length > 0
      ? `Not included: ${omitted.slice(0, 5).join(", ")}${omitted.length > 5 ? " and more" : ""}.`
      : "",
    staleComments > 0
      ? `${count(staleComments, "comment")} ${staleComments === 1 ? "is" : "are"} about removed text and stayed here.`
      : "",
  ]
    .filter(Boolean)
    .join(" ")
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

/** What of it a browser does not show, and how it is seen; empty when a browser shows all. */
export function onlyHereWords({ variations, notes }: ShareContents, opens: string): string {
  const kept = [variations > 0 ? "variations" : "", notes > 0 ? "notes" : ""].filter(Boolean)
  return kept.length === 0
    ? ""
    : `A browser shows the page alone. Its ${kept.join(" and ")} are in the data beside it: \`qualitylayer open-shared ${opens}\` shows them.`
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
  const { shareState } = await import("../../server/share.ts")
  const asked = await askedOf(flags, readStdin)
  if (!asked.ok) return asked
  const state = await shareState(ctx, target)
  if (!state.ok) return state
  const told = (words: string) => warningWords(state.data, words)
  if (state.data.warning !== undefined && flags.anyway === undefined)
    return err({
      code: "bad_args",
      message: `Nothing was shared. ${told(state.data.warning)} Add --anyway to share it as it is.`,
    })
  const { commentsMark } = state.data
  const wish = { ...asked.data, commentsMark }
  const shared = await sharedAnyway(ctx, target, wish, flags.anyway !== undefined)
  if (!shared.ok) return shared
  const { link, round, contents } = shared.data
  const warning = [shared.data.warning, shared.data.note].filter(Boolean).join(" ")
  return ok({
    url: link.url,
    ends: link.ends === null ? null : new Date(link.ends).toISOString(),
    ...(flags.password === undefined || link.password === undefined
      ? {}
      : { password: link.password }),
    version: round,
    holds: holdsWords(contents),
    ...(warning ? { warning: told(warning) } : {}),
    message: `Anyone with the link${link.password ? " and the password" : ""} can read it ${link.ends === null ? "until it is deleted" : "until it ends"}. It reads in any browser; QualityLayer opens it with \`qualitylayer open-shared\`. ${[onlyHereWords(contents, "<link>"), laterWords(shared.data)].filter(Boolean).join(" ")}`,
  })
}

export async function documentShareCmd(
  ctx: Ctx,
  step: "plan" | "verify",
  rest: string[],
): Promise<Result<unknown>> {
  const asked = strictArgs(rest, documentShareUsage(step), {
    values: ["days"],
    switches: ["password", "password-stdin", "no-end", "anyway"],
    max: 0,
  })
  if (!asked.ok) return asked
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const { targetOfStop } = await import("../../server/share-target.ts")
  const target = await targetOfStop(ctx, task.data, step)
  const { values, on } = asked.data
  const given = SHARE_FLAGS.filter(on).map((name) => [name, true as const])
  const flags = { ...values, ...Object.fromEntries(given) }
  return target.ok ? shareTarget(ctx, target.data, flags) : target
}
