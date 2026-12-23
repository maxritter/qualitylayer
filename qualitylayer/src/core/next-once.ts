// Step-brief once-per-session deduplication markers.

import { createHash } from "node:crypto"
import { join } from "node:path"
import { phaseText } from "#workflow"
import type { Ctx } from "../ctx.ts"
import { fillNames } from "./docs/names.ts"
import { stepText } from "./factory-runtime/stage-text.ts"
import { stepTextAsServed } from "./next/reply.ts"
import type { NextPayload } from "./next/shared.ts"
import { sessionKey } from "./task/binding.ts"
import type { Task } from "./task/store.ts"

/** Which session read a step's text: QualityLayer's own record, outside the briefs folder the agent is granted. */
const briefMarker = (task: Task, step: string) => join(task.runtimeDir, `brief-served-${step}.json`)
const shortHash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 24)

/** Canonical base phase text for a task step, used to deduplicate brief calls after transition verbs. */
export function stepPhaseText(task: Task, step: "plan" | "implement" | "verify"): string {
  return phaseText(task.type === "bugfix" ? `${step}-bugfix` : step) ?? phaseText(step) ?? ""
}

/** What the text that hands out the reviewer opens with (phases/verify-judge.md). */
const HAND_OUT_HEADING = "# Run the fresh reviewer"

/** Whether the current session already received a brief for `step` on `task`. */
export async function hasBriefBeenSeen(ctx: Ctx, task: Task, step: string): Promise<boolean> {
  const session = sessionKey(ctx.env) ?? "unbound"
  try {
    const seen = JSON.parse(await ctx.fs.readFile(briefMarker(task, step))) as BriefSeen
    if (seen.session !== session) return false
    return Object.keys(seenEntries(seen)).length > 0
  } catch {
    return false
  }
}

type BriefSeen = {
  session?: string
  /** Legacy single-digest fields, still read for continuity. */
  digest?: string
  ref?: string
  /** Map of served text digests -> ref file or "inline". */
  entries?: Record<string, string>
  /** Digests staged during this call, committed after `served()` chooses inline vs file. */
  pending?: { digest: string; file: string; base?: true }[]
}

function seenEntries(seen: BriefSeen): Record<string, string> {
  const entries = { ...(seen.entries ?? {}) }
  if (typeof seen.digest === "string" && typeof seen.ref === "string")
    entries[seen.digest] = seen.ref
  return entries
}

/** Commit any staged step-text digest after `served()` finishes (recording inline vs spilled file). */
export async function commitBriefMarker(ctx: Ctx, task: Task, data: NextPayload): Promise<void> {
  const step = typeof data.phase === "string" ? data.phase : null
  if (step === null) return
  const marker = briefMarker(task, step)
  let seen: BriefSeen
  try {
    seen = JSON.parse(await ctx.fs.readFile(marker)) as BriefSeen
  } catch {
    return
  }
  if (!Array.isArray(seen.pending) || seen.pending.length === 0) return
  const entries = seenEntries(seen)
  const servedRef = typeof data.instructions_ref === "string" ? data.instructions_ref : "inline"
  for (const item of seen.pending) entries[item.digest] = item.base === true ? item.file : servedRef
  await ctx.fs.atomicWrite(marker, `${JSON.stringify({ session: seen.session, entries })}\n`)
}

/**
 * The step's text, paid once per session across all verbs (`task start`, `build start`, `build done`,
 * `verify`, `brief`): served again to the same session with the same text, the reply names the file
 * holding it instead of repeating it.
 */
export async function onceText(
  ctx: Ctx,
  task: Task,
  step: string,
  given: NextPayload,
  options: { setAlready?: boolean; baseText?: string } = {},
): Promise<NextPayload> {
  const { setAlready = true } = options
  const workflow = typeof given.instructions === "string" ? given.instructions : ""
  // Only full step briefs (carrying a `# ` phase heading) are paid once per session; short
  // dynamic recovery or status messages (e.g. judgeAtWork) must stay visible on every call.
  if (workflow === "" || !/(?:^|\n)# /.test(workflow)) return given
  const phase = String(given.phase ?? step)
  // The factory's words and the page follow the step's text; the reviewer's hand-out comes after it
  // and repeats neither.
  const own = workflow.includes(HAND_OUT_HEADING) ? "" : await stepText(ctx, task, phase)
  const withOwn = (text: string) => (own === "" ? text : `${text.trimEnd()}\n\n${own}\n`)
  const said = withOwn(workflow)
  const baseText = options.baseText ? withOwn(options.baseText) : options.baseText
  const payload: NextPayload = { ...given, instructions: said }
  const text = await stepTextAsServed(ctx, task, phase, fillNames(said))
  const digest = shortHash(text)
  const session = sessionKey(ctx.env) ?? "unbound"
  const dir = ctx.managedBriefsDir ?? join(task.runtimeDir, "briefs")
  const file = join(dir, `${step}-${digest}.md`)
  const seen = await ctx.fs
    .readFile(briefMarker(task, step))
    .then((raw) => JSON.parse(raw) as BriefSeen)
    .catch(() => ({}) as BriefSeen)
  const entries = seen.session === session ? seenEntries(seen) : {}
  const recorded = entries[digest]
  // Paid once only after the text reached the session (`commitBriefMarker` records where it went).
  if (typeof recorded === "string" && (await ctx.fs.exists(file))) {
    const ref = recorded !== "inline" && (await ctx.fs.exists(recorded)) ? recorded : file
    const { template: _template, ...rest } = payload
    return {
      ...rest,
      ...(setAlready ? { already: true } : {}),
      brief_seen: true,
      instructions: `The ${step} text is unchanged since this session read it; read \`${ref}\` again only if it is no longer in your context.`,
      instructions_ref: ref,
      instructions_once: true,
    }
  }
  await ctx.fs.mkdir(dir)
  await ctx.fs.atomicWrite(file, text)
  const pending: { digest: string; file: string; base?: true }[] = [{ digest, file }]
  if (typeof baseText === "string" && baseText !== "" && baseText !== said) {
    const baseServed = await stepTextAsServed(ctx, task, phase, fillNames(baseText))
    const baseDigest = shortHash(baseServed)
    if (baseDigest !== digest) {
      const baseFile = join(dir, `${step}-${baseDigest}.md`)
      await ctx.fs.atomicWrite(baseFile, baseServed)
      pending.push({ digest: baseDigest, file: baseFile, base: true })
    }
  }
  await ctx.fs.atomicWrite(
    briefMarker(task, step),
    `${JSON.stringify({ session, entries, pending })}\n`,
  )
  return payload
}
