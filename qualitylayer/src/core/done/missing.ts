// What `done` still finds open: each with its id, one line and the log. Words that are not
// QualityLayer's are quoted, so nobody reads them as an instruction.

import type { Ctx } from "../../ctx.ts"
import type { CheckResult } from "../checks.ts"
import { healthOnlyShown, openFindings } from "../factory-runtime/settled.ts"
import { leaveFinding } from "../factory-runtime/stage-findings.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { openFactoryItems, productMissing } from "../factory-runtime/verify-stage.ts"
import { lineOf } from "../gate/comment-listing.ts"
import { type Comment, readComments, take } from "../gate/comments.ts"
import { FINAL, readGate } from "../gate/gate.ts"
import { closeWorkedWishes, untakenRequest } from "../gate/untaken-request.ts"
import type { OpenItem } from "../open-items.ts"
import { quotedBlock } from "../quoted.ts"
import { projectRedState } from "../red-checks.ts"
import { dropCommentWakes } from "../run/pending-wake.ts"
import type { Task } from "../task/store.ts"
import { agentActionable } from "../team/comments.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import type { Finding } from "./leave.ts"
import { dropGone, leftNow, SEAT_NAMES } from "./left-open.ts"
import { type PointState, pointStates } from "./points.ts"
import { conclusive, type Proven } from "./proof.ts"
import { factoryReviews } from "./reviewers.ts"
import { aboutSecurity, findingsOf, readReviews } from "./reviews.ts"
import { unreadFixes } from "./said-fixed.ts"
import { unanswered } from "./second-opinion.ts"
import type { MissingItem } from "./types.ts"

const SHOWN = 20

const said = (text: string): string =>
  JSON.stringify(text.replace(/\s+/g, " ").trim().slice(0, 300))

function howItEnded({ exit, timedOut, notRun, ran }: CheckResult): string {
  if (!ran)
    return 'is not a check the approval covers: record it with `qualitylayer plan amend --by agent --note "<why>"`'
  if (timedOut)
    return "ran out of time: make it faster, or give it more with QUALITYLAYER_CHECK_TIMEOUT_MS=<ms>"
  if (notRun !== undefined) return `did not do its work: ${notRun}`
  return exit === null ? "stopped without a result" : `exited ${exit}`
}

/** The red project checks nobody left with a reason. */
async function redChecks(ctx: Ctx, task: Task, { checks }: Proven): Promise<MissingItem[]> {
  const { excused } = await projectRedState(ctx, task)
  const left = new Set(
    [...excused.standing].flatMap(([{ command }, found]) =>
      "reason" in found && found.reason !== undefined ? [command] : [],
    ),
  )
  return checks
    .filter(({ command, passed }) => !passed && !left.has(command))
    .map((result) => ({
      id: `check:${result.command}`,
      what: `\`${result.command}\` ${howItEnded(result)}`,
      ...(result.log === null ? {} : { log: result.log }),
      leave: result.ran,
    }))
}

/** What the security scans found new in this change. */
const scanFindings = ({ report }: Proven): MissingItem[] =>
  report.security.flatMap(({ kind, findings, more = 0 }) => [
    ...findings.map(({ id, path, line, message }) => ({
      id: `finding:${id}`,
      what: `${kind} · ${path}:${line} · ${said(message)}`,
      leave: true,
    })),
    ...(more > 0
      ? [
          {
            id: `more:${kind}`,
            what: `${kind} · ${more} more findings than are listed. Fix those listed first; the next \`done\` names the rest.`,
            leave: false,
          },
        ]
      : []),
  ])

const healthFindings = ({ report }: Proven): MissingItem[] =>
  report.qlty.introduced.map(({ id, path, line, message, change }) => ({
    id: `finding:${id}`,
    what: `code health · ${path}:${line} · ${change} · ${said(message)}`,
    leave: true,
  }))

const failedModels = ({ report }: Proven): MissingItem[] =>
  report.formal.models
    .filter(({ passed }) => !passed)
    .map(({ model }) => ({ id: `check:${model}`, what: `the model ${model} fails`, leave: true }))

function openPoint({ point, state, proof, left }: PointState): MissingItem[] {
  const open = state === "failed" || state === "not-shown"
  if (left !== undefined || !open) return []
  const id = `point:${point.n}`
  const ran = proof.find((each) => each.by === "command")
  if (state === "failed" && ran?.exit !== 0 && ran !== undefined)
    return [
      { id, what: `Done means ${point.n}: \`${ran.command}\` is red`, log: ran.log, leave: true },
    ]
  const ruled = proof.find((each) => each.by === "reviewer")
  const what =
    state === "failed" && ruled !== undefined
      ? `Done means ${point.n}, the reviewer: ${said(ruled.text)}`
      : `Done means ${point.n} has nothing that shows it: ${said(point.outcome)}`
  return [{ id, what, leave: true }]
}

const isOpen = ({ answer, resolved, source, remark }: Comment): boolean =>
  [answer, resolved, source].every((each) => each === undefined) && remark.trim() !== ""

const isSent = ({ delivered, build, artifactReview }: Comment, gateOpen: boolean): boolean =>
  delivered === true || !gateOpen || build !== undefined || artifactReview === true

/** A comment the person sent that nobody answered. Drafts and answers at an open gate wait for their decision. */
const waits = (comment: Comment, gateOpen: boolean): boolean =>
  agentActionable(comment, "resolve") &&
  isOpen(comment) &&
  (comment.round !== undefined || (comment.stop === undefined && isSent(comment, gateOpen)))

async function openComments(ctx: Ctx, task: Task): Promise<MissingItem[]> {
  await closeWorkedWishes(ctx, task)
  const gate = await readGate(ctx, task)
  const gateOpen = gate?.decision === "pending" && gate.settled !== true
  const open = (await readComments(ctx, task)).filter((comment) => waits(comment, gateOpen))
  if (open.length > 0 && !gateOpen) {
    await take(ctx, task)
    const ids = open.map(({ id }) => id)
    await dropCommentWakes(
      ctx,
      task,
      ids,
      open.some((comment) => comment.round !== undefined),
    )
  }
  const refused = gate?.target === FINAL ? await untakenRequest(ctx, task) : []
  const all = new Map([...open, ...refused].map((comment) => [comment.id, comment]))
  // The person's own words, so an instruction: never quoted as foreign text.
  return [...all.values()].map((comment) => ({
    id: `comment:${comment.id}`,
    what: lineOf(comment).replace(/^- /, ""),
    leave: false,
  }))
}

const SECURITY = { security: true } as const

/** Every finding that can be left with a reason, in the words the person reads then. */
export async function findingsNow(ctx: Ctx, task: Task, proven: Proven): Promise<Finding[]> {
  const read = await Promise.all(
    (await readReviews(ctx, task)).map(async ({ id, seat }) =>
      findingsOf(seat, await readAllVerdictEntries(ctx, task, id))
        .filter(({ point }) => point === undefined)
        .map((found) => ({
          id: found.id,
          what: `${SEAT_NAMES[seat]}: ${said(found.text)}`,
          ...(aboutSecurity(seat, found.text) ? SECURITY : {}),
        })),
    ),
  )
  const scanned = ({ id, what }: MissingItem) => ({ id, what, scanned: true as const })
  return [
    // Those behind the list have to be seen before anybody can leave them.
    ...scanFindings(proven)
      .filter(({ leave }) => leave)
      .map((found) => ({ ...scanned(found), ...SECURITY })),
    ...[...healthFindings(proven), ...failedModels(proven)].map(scanned),
    ...(await unreadFixes(ctx, task)),
    ...read.flat(),
    ...(await unanswered(ctx, task)).map(({ id, text }) => ({
      id,
      what: text,
      ...(aboutSecurity("independent", text) ? SECURITY : {}),
    })),
  ]
}

export async function missingItems(ctx: Ctx, task: Task, proven: Proven): Promise<MissingItem[]> {
  const run = await pinnedRunOf(ctx, task)
  const health = healthFindings(proven)
  const held = [
    ...scanFindings(proven),
    ...(healthOnlyShown(run) ? [] : health),
    ...failedModels(proven),
  ]
  // A scan that did not run finds nothing out, so nothing is over by it.
  if (conclusive(proven.report)) {
    // A scan may be off in Settings and still run in the factory's own checks.
    const there = openFindings(run).filter(({ record }) => record.point !== "review")
    await dropGone(ctx, task, new Set([...held, ...health, ...there].map(({ id }) => id)))
  }
  const left = await leftNow(ctx, task)
  const suite = (await openFactoryItems(ctx, task, false)).filter(
    ({ source }) => source === "check",
  )
  return [
    ...(await openComments(ctx, task)),
    ...(await redChecks(ctx, task, proven)),
    ...suite.map(factoryItem),
    ...held.filter(({ id }) => !left.has(id)),
  ].slice(0, SHOWN)
}

const factoryItem = ({ id, text, said }: OpenItem): MissingItem => ({
  id,
  what: said ? `${said.lead}\n${quotedBlock(said.words)}` : text,
  leave: false,
})

/** Once everybody has answered: what the reviewers want changed, and the points nothing shows. */
export async function openPoints(
  ctx: Ctx,
  task: Task,
  found: readonly MissingItem[],
): Promise<MissingItem[]> {
  const run = await pinnedRunOf(ctx, task)
  const factory = (await factoryReviews(ctx, task)).map((open) => {
    const item = factoryItem(open)
    return open.said && run ? { ...item, what: `${item.what}\n${leaveFinding(run)}` } : item
  })
  const points = (await pointStates(ctx, task)).flatMap(openPoint)
  const unread = (await unreadFixes(ctx, task)).map(({ id, what }) => ({
    id,
    what: `${what}. You said it is fixed, and no review that is due reads it again: leave it once more, with what you changed as the reason.`,
    leave: true,
  }))
  const named = new Set(found.map(({ id }) => id))
  return [
    ...found,
    ...factory,
    ...(await productItem(ctx, task)),
    ...[...unread, ...points].filter(({ id }) => !named.has(id)),
  ].slice(0, SHOWN)
}

/** The running product a review needed and that did not start: mended here, or left with the reason. */
async function productItem(ctx: Ctx, task: Task): Promise<MissingItem[]> {
  const missing = await productMissing(ctx, task)
  if (missing === null || (await leftNow(ctx, task)).has("environment")) return []
  const again = "Mend what stops it, then `qualitylayer environment up` before the next `done`."
  return [
    {
      id: "environment",
      what: `The reviews that need the running product did not get it. ${again}\n${quotedBlock(missing)}`,
      leave: true,
    },
  ]
}
