// Which pages nobody changes by hand or by a command any more: a page a Plan was approved with, a stop's
// page after its decision, and everything in a closed task. One answer for every way a page is written.

import { basename, dirname } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { readApprovedPlan } from "../gate/approved-plan.ts"
import { planPictureRefs } from "../plan-assets.ts"
import { stopPageOfFile } from "../stop/names.ts"
import { attrOf, elementsOf } from "../stop/splice.ts"
import { stopState } from "../stop/standing.ts"
import { reservedPages, type Stop, stopOfFile, taskStops } from "../stop/stops.ts"
import { isArchived } from "../task/archive.ts"
import { isTerminal, loadTask, type Task } from "../task/store.ts"
import { isFrozenSelection } from "./format.ts"
import { LASTING_FIXED } from "./lasting-home.ts"
import { parseArtifactReference } from "./reference.ts"
import type { ArtifactHome } from "./store.ts"
import type { ArtifactMutation } from "./workspace.ts"
import { storedRoot } from "./workspace-adopt.ts"

const CLOSED = "This task is closed; its artifacts are read-only"
const APPROVED =
  "This page is part of the approved Plan. Say in the conversation what should change on it."
const DECIDED =
  "You decided on this page already. Say in the conversation what should change on it."
const FIXED = "This design is fixed in the Plan. Create a variation and propose an amendment."
const LEGACY = "Save this legacy design through Source and history before editing on the canvas."
const RECORDS =
  "The recorded pictures and the proof on this page come from the records. Change the text around them."

type TaskHome = Extract<ArtifactHome, { scope: "task" }>

/** The task whose folder this is; null for a folder that holds none. */
function taskOf(ctx: Ctx, home: TaskHome): Promise<Task | null> {
  const root = home.root ?? dirname(dirname(dirname(home.dir)))
  // `<home>/projects/<repository>/tasks/<task>` (paths.ts).
  const id = basename(dirname(dirname(home.runtimeDir)))
  return loadTask(ctx, { root, id }, basename(home.dir)).catch(() => null)
}

/** The stop this file is the page of, with its task; null for any other artifact. */
export async function stopPageAt(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
): Promise<{ task: Task; stop: Stop } | null> {
  if (home.scope !== "task" || stopPageOfFile(file) === null) return null
  const task = await taskOf(ctx, home)
  const stop = task === null ? null : await stopOfFile(ctx, task, file)
  return task === null || stop === null ? null : { task, stop }
}

async function decidedLock(ctx: Ctx, home: ArtifactHome, file: string): Promise<string | null> {
  const at = await stopPageAt(ctx, home, file)
  if (at === null) return null
  const { run } = await taskStops(ctx, at.task)
  const state = await stopState(ctx, at.task, at.stop, run)
  if (state !== "decided" && state !== "skipped") return null
  return at.stop.surface === "plan" ? APPROVED : DECIDED
}

async function closedLock(ctx: Ctx, home: ArtifactHome): Promise<string | null> {
  if (home.scope !== "task") return null
  const task = await taskOf(ctx, home)
  if (task === null) return null
  return isTerminal(task.stage) || (await isArchived(ctx, task)) ? CLOSED : null
}

/** Why this page cannot be written now; null when it can. */
const writeLock = async (ctx: Ctx, home: ArtifactHome, file: string) =>
  (await closedLock(ctx, home)) ?? (await decidedLock(ctx, home, file))

async function isInApprovedPlan(ctx: Ctx, home: ArtifactHome, file: string): Promise<boolean> {
  const approved = home.scope === "task" ? await readApprovedPlan(ctx, home) : null
  if (approved === null) return false
  return planPictureRefs(approved).some((ref) => parseArtifactReference(ref)?.file === file)
}

/** Why nobody edits this page on the page itself; null when they can. */
export async function pageLock(ctx: Ctx, home: ArtifactHome, file: string): Promise<string | null> {
  if (storedRoot(file)) return LEGACY
  if (home.scope === "project") return home.lasting?.fixed ? LASTING_FIXED : null
  if (isFrozenSelection(file) || (await isInApprovedPlan(ctx, home, file))) return FIXED
  return writeLock(ctx, home, file)
}

const REMOVES = new Set<ArtifactMutation["action"]>(["rename", "delete", "deleteDraft"])
const COPIES = new Set<ArtifactMutation["action"]>(["copy", "copyDraft"])
const TO_A_NAME = new Set<ArtifactMutation["action"]>(["rename", ...COPIES])

/** Why the name of a stop's page cannot be given away or taken by something else. */
async function nameLock(
  ctx: Ctx,
  home: TaskHome,
  file: string,
  { change, exists }: { change: ArtifactMutation; exists: boolean },
): Promise<string | null> {
  const names = await reservedPages(ctx, home)
  const taken =
    "name" in change && TO_A_NAME.has(change.action) ? stopPageOfFile(change.name) : null
  if (taken !== null && names.has(taken))
    return `${taken} is the name of a stop's page. Choose another name.`
  const own = stopPageOfFile(file)
  if (own === null || !names.has(own)) return null
  if (REMOVES.has(change.action))
    return "This page belongs to its stop. The agent draws it again; it is not renamed or deleted."
  return change.action === "write" && !exists
    ? `${own} is the name of a stop's page. Start it with \`qualitylayer artifact new ${own}\`.`
    : null
}

/** The one check in front of every write of an artifact, whoever asks. */
export async function guardPage(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  request: { change: ArtifactMutation; exists: boolean },
): Promise<Result<void>> {
  if (home.scope !== "task") return ok(undefined)
  // A copy leaves the page as it was decided.
  const lock = COPIES.has(request.change.action) ? closedLock : writeLock
  const why = (await nameLock(ctx, home, file, request)) ?? (await lock(ctx, home, file))
  return why === null ? ok(undefined) : err({ code: "bad_args", message: why })
}

const recordsOn = (html: string): string =>
  elementsOf(html)
    .flatMap((element) => {
      const picture = attrOf(element, "data-ql-evidence")
      if (picture !== undefined) return [picture.trim()]
      return attrOf(element, "data-ql-proof") === undefined ? [] : ["proof"]
    })
    .join("\n")

/** A person's own save of a page's source may not add, drop or swap what the records put there. */
export async function guardRecords(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  { before, after }: { before: string; after: string },
): Promise<Result<void>> {
  if ((await stopPageAt(ctx, home, file)) === null || recordsOn(before) === recordsOn(after))
    return ok(undefined)
  return err({ code: "bad_args", message: RECORDS })
}
