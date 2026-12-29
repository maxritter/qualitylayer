import type { Ctx } from "../../ctx.ts"
import { proofOf } from "../acceptance.ts"
import { userPoints } from "../checklist.ts"
import { type BuildLog, readBuildRecord } from "../docs/build-log.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { sectionRanges } from "../docs/rules/types.ts"
import { doneMeansOf } from "../done-means.ts"
import { withoutExemptNotes } from "../exempt-notes.ts"
import type { Item } from "../items.ts"
import { findingAnswers } from "../small-findings.ts"
import { readAssignment } from "../verification.ts"
import { evidencePictureItems } from "./items-evidence.ts"
import { itemHash, makeItem, plainText } from "./items-helpers.ts"
import {
  changedAfter,
  changedWords,
  commitsSince,
  headline,
  type LaterCommit,
} from "./review-notes.ts"
import { readEvents, type Task, taskDocPath } from "./store.ts"

type Findings = {
  commits: LaterCommit[] | null
  done: Map<number, string>
  steps: Map<string, string>
  points: Set<string>
}

const lowerFirst = (text: string) =>
  /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text

async function findingsContext(ctx: Ctx, task: Task): Promise<Findings> {
  const head = (await readAssignment(ctx, task).catch(() => null))?.head
  return {
    commits:
      head !== undefined && /^[0-9a-f]{7,40}$/i.test(head)
        ? await commitsSince(ctx, task.repoRoot, head)
        : null,
    done: new Map((await doneMeansOf(ctx, task)).map((p) => [p.n, p.outcome])),
    steps: new Map((await proofOf(ctx, task)).steps.map((s) => [s.id, s.action])),
    points: new Set(),
  }
}

function failedHeadline(verdict: { kind: string; subject: string; text: string }, seen: Findings) {
  const n = Number(verdict.subject)
  const outcome = verdict.kind === "done" ? seen.done.get(n) : undefined
  if (outcome !== undefined) return `Done means ${n} is not met: ${lowerFirst(plainText(outcome))}`
  const id = verdict.kind === "acceptance" ? verdict.subject.toUpperCase() : ""
  const step = seen.steps.get(id)
  if (step !== undefined) return `Step ${id} fails: ${lowerFirst(plainText(step))}`
  return headline(verdict.text)
}

/** The latest time each slice's failing check was recorded open, after its last fix did not hold. */
export async function openedChecks(ctx: Ctx, task: Task): Promise<Map<number, number>> {
  const opened = new Map<number, number>()
  for (const event of await readEvents(ctx, task))
    if (event.event === "slice_check_open" && typeof event.slice === "number")
      opened.set(event.slice, Math.max(opened.get(event.slice) ?? 0, Number(event.ts)))
  return opened
}

/**
 * Whether the judge's latest verdict on a point (`done 1`, `outline T4`: kind and subject as a gap
 * names them) is a pass: a gap left open earlier that a later judge passed is settled.
 */
export function pointPassed(log: Pick<BuildLog, "verification">, point: string): boolean {
  let latest: string | null = null
  for (const iteration of log.verification)
    for (const v of iteration.verdicts)
      if (v.verdict !== "NOTE" && `${v.kind} ${v.subject}`.trim() === point) latest = v.verdict
  return latest === "PASS"
}

function addGapItem(
  items: Map<string, Item>,
  gap: { subject?: unknown; text?: unknown },
  log: BuildLog,
  seen: Findings,
): void {
  const text = typeof gap.text === "string" ? gap.text : ""
  const subject = typeof gap.subject === "string" ? gap.subject : ""
  const id = `verify:open-gap:${itemHash(`${subject} ${text}`, 8)}`
  if (text === "" || items.has(id)) return
  if (subject !== "" && (pointPassed(log, subject) || seen.points.has(subject))) return
  const [kind = "", n = ""] = subject.split(" ")
  items.set(
    id,
    makeItem({
      id,
      step: "verify",
      kind: "found",
      kindLabel: "Decide · still open after checking",
      what: failedHeadline({ kind, subject: n, text }, seen),
      why: `A fix round found no code to change for ${subject === "" ? "this" : subject}: it needs your decision or a change to the Plan.`,
      details: text,
    }),
  )
}

async function openGapItems(ctx: Ctx, task: Task, log: BuildLog, seen: Findings): Promise<Item[]> {
  const items = new Map<string, Item>()
  for (const event of await readEvents(ctx, task)) {
    if (event.event !== "fix_gaps_open" || !Array.isArray(event.gaps)) continue
    for (const gap of event.gaps as { subject?: unknown; text?: unknown }[])
      addGapItem(items, gap, log, seen)
  }
  return [...items.values()]
}

async function confirmPointItems(ctx: Ctx, task: Task): Promise<Item[]> {
  const reviewPath = taskDocPath(task, "verify")
  const description = (await ctx.fs.exists(reviewPath))
    ? parseDoc(await ctx.fs.readFile(reviewPath)).body
    : ""
  const currentContext = sectionRanges(description)
    .filter((section) => /^(?:Fixed after Verify|Evidence)$/i.test(section.heading))
    .map(
      (section) =>
        `## ${section.heading}\n\n${description
          .split(/\r?\n/)
          .slice(section.start, section.end - 1)
          .join("\n")
          .trim()}`,
    )
    .join("\n\n")
  return (await userPoints(ctx, task)).map((point) => {
    const a = point.attested
    return makeItem({
      id: `verify:confirm:${point.id}`,
      step: "verify",
      kind: "confirm",
      what: point.label,
      ...(point.text !== "" || currentContext !== ""
        ? { why: [point.text, currentContext].filter(Boolean).join("\n\n") }
        : {}),
      blocking: false,
      uncounted: true,
      ask: point.ask,
      ...(a !== undefined
        ? {
            state: "settled" as const,
            settledAt: a.at,
            answer: { kind: "confirm" as const, at: a.at, by: a.by, note: a.text },
          }
        : {}),
    })
  })
}

async function judgeNoteItems(
  ctx: Ctx,
  task: Task,
  verdicts: BuildLog["verification"][number]["verdicts"],
  seen: Findings,
): Promise<Item[]> {
  const found = new Set<string>()
  const answers = await findingAnswers(ctx, task)
  const items: Item[] = []
  for (const verdict of await withoutExemptNotes(ctx, task, verdicts)) {
    if (verdict.verdict !== "NOTE" || found.has(verdict.text)) continue
    found.add(verdict.text)
    const changed = changedWords(changedAfter(verdict.text, seen.commits))
    const written = answers(verdict)
    items.push(
      makeItem({
        id: `verify:found:${itemHash(verdict.text, 8)}`,
        step: "verify",
        kind: "found",
        kindLabel: "Found while checking",
        what: headline(verdict.text),
        details: verdict.text,
        tag: changed ?? "follow-up",
        uncounted: true,
        ...(written !== undefined
          ? {
              state: "settled" as const,
              settledAt: written.at,
              answer: {
                kind: written.stance === "taken" ? ("fix" as const) : ("accept" as const),
                at: written.at,
                note: written.text,
              },
            }
          : {}),
      }),
    )
  }
  return items
}

/**
 * The final review's items: the points only you can confirm, what the checks found, what the agent
 * decided, the result to look at.
 */
export async function reviewItems(ctx: Ctx, task: Task): Promise<Item[]> {
  const parsed = await readBuildRecord(ctx, task)
  const last = parsed.verification[parsed.verification.length - 1]
  const seen = await findingsContext(ctx, task)
  const [confirms, notes, gaps, pictures] = await Promise.all([
    confirmPointItems(ctx, task),
    judgeNoteItems(ctx, task, last?.verdicts ?? [], seen),
    openGapItems(ctx, task, parsed, seen),
    evidencePictureItems(ctx, task, last),
  ])
  // The screens are there to look at: none waits for an answer.
  const shown = pictures.map((picture) => ({ ...picture, uncounted: true as const }))
  return [...confirms, ...notes, ...gaps, ...shown]
}
