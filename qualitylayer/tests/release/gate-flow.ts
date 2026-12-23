// What the release gate checks and records about a task of the three steps (Plan, Implement, Verify):
// its three files, when each step began, the person's side of the Plan's gate (a Your call, a
// locked Approve, time to read) and the planner session that must not end before the person
// decides. Pure functions and small classes over the App's API, so tests/release/gate-flow.test.ts
// runs them with stubbed responses and no agent.

import { flattenItems, type Item } from "../../src/core/items.ts"

// ---------------------------------------------------------------------------- the folder

/** The three documents of a task, spelled out: the oracle must not read the table it checks. */
export const TASK_FILES = ["01-plan.md", "02-implement.md", "03-verify.md"] as const
/** The only folders a task holds besides its three files. */
export const TASK_FOLDERS = [
  "artifacts",
  "reviews",
  "records",
  "evidence",
  "agents",
  "assets",
  "research",
] as const

export type FolderEntry = { name: string; dir: boolean; recordedOutput?: boolean }

/** How many of the three files exist once a task has reached a stage. */
const FILES_AT: Record<string, number> = {
  plan: 1,
  // The build session writes 02-implement.md and 03-verify.md as it goes; the stop before the build has only the Plan.
  implement: 1,
  verify: 2,
  shipped: 3,
}

/**
 * The oracle for a task's folder: the files its stage has reached are there, no other document,
 * file or folder is. Artifacts, reviews, records, evidence, build context (`agents/`), helpers'
 * reports (`research/`) and portable Plan pictures (`assets/`) are optional side folders.
 */
export function taskFilesCheck(
  entries: readonly FolderEntry[],
  stage: string,
): { ok: boolean; problems: string[] } {
  const files = TASK_FILES
  const folders = TASK_FOLDERS
  const problems: string[] = []
  const names = new Set(entries.map((e) => e.name))
  for (const entry of entries) {
    if (entry.name === ".DS_Store") continue
    if (entry.dir) {
      if (!(folders as readonly string[]).includes(entry.name))
        problems.push(`unexpected folder ${entry.name}/`)
    } else if (entry.name.endsWith(".md")) {
      if (!entry.recordedOutput && !(files as readonly string[]).includes(entry.name))
        problems.push(`unexpected document ${entry.name}`)
    } else problems.push(`unexpected file ${entry.name}`)
  }
  for (const name of files.slice(0, FILES_AT[stage] ?? 0))
    if (!names.has(name)) problems.push(`missing ${name}`)
  return { ok: problems.length === 0, problems }
}

// ---------------------------------------------------------------------------- stage times

export type TaskEventRow = { ts?: number; event?: string; from?: string; to?: string } & Record<
  string,
  unknown
>

const STAGE_ORDER = ["plan", "implement", "verify", "shipped"]
/** The events that show where a step's time went inside it. */
const MILESTONES = [
  "plan_drafted",
  "gate_opened",
  "gate_decided",
  "implement_stop_shown",
  "implement_started",
]

export type StageReport = {
  /** When the task first entered each stage it reached (ISO). */
  stageTimes: Record<string, string>
  /** Minutes from a stage's first entry to the next stage's first entry; fix rounds stay in their step. */
  stageMinutes: Record<string, number>
  /** How often each stage was entered. */
  stageVisits: Record<string, number>
  /** The stages first entered in order. */
  inOrder: boolean
  /** Stages before the last one reached that were never entered. */
  missing: string[]
  /** Plan drafted, gates opened and decided, the Implement stop and start, with their time. */
  milestones: {
    event: string
    at: string
    target?: string
    decision?: string
    by?: string
    review?: string
  }[]
}

const iso = (ms: number) => new Date(ms).toISOString()

/** Per-step timestamps from the task's `events.ndjson`: the stage table's own record of each entry. */
export function stageReport(events: readonly TaskEventRow[]): StageReport {
  const order: readonly string[] = STAGE_ORDER
  const first = new Map<string, number>()
  const visits = new Map<string, number>()
  const timed = events.filter((e): e is TaskEventRow & { ts: number } => typeof e.ts === "number")
  for (const e of timed) {
    const stage = e.event === "task_created" ? "plan" : e.to
    if (typeof stage !== "string" || !order.includes(stage)) continue
    if (!first.has(stage)) first.set(stage, e.ts)
    if (e.event !== "task_created") visits.set(stage, (visits.get(stage) ?? 0) + 1)
  }
  const reached = order.filter((stage) => first.has(stage))
  const last = reached.length === 0 ? -1 : order.indexOf(reached[reached.length - 1] as string)
  const stageTimes: Record<string, string> = {}
  const stageMinutes: Record<string, number> = {}
  for (const stage of reached) stageTimes[stage] = iso(first.get(stage) as number)
  for (let i = 0; i < reached.length - 1; i++) {
    const [a, b] = [reached[i] as string, reached[i + 1] as string]
    stageMinutes[a] = Math.round(((first.get(b) as number) - (first.get(a) as number)) / 6000) / 10
  }
  let inOrder = true
  for (let i = 1; i < reached.length; i++)
    if (
      (first.get(reached[i] as string) as number) < (first.get(reached[i - 1] as string) as number)
    )
      inOrder = false
  return {
    stageTimes,
    stageMinutes,
    stageVisits: Object.fromEntries(
      order.filter((s) => visits.has(s)).map((s) => [s, visits.get(s) as number]),
    ),
    inOrder,
    missing: order.slice(0, Math.max(last, 0)).filter((stage) => !first.has(stage)),
    milestones: timed
      .filter((e) => MILESTONES.includes(String(e.event)))
      .map((e) => ({
        event: String(e.event),
        at: iso(e.ts),
        ...(typeof e.target === "string" ? { target: e.target } : {}),
        ...(typeof e.decision === "string" ? { decision: e.decision } : {}),
        ...(typeof e.by === "string" ? { by: e.by } : {}),
        // The agent that reviewed the drafted Plan (null: no other agent was installed).
        ...(typeof e.review === "string" ? { review: e.review } : {}),
      })),
  }
}

/** What the report holds about a finished (or stopped) task: the folder oracle and the stage record. */
export type Verdict = {
  /** The three-file oracle. */
  taskFiles: boolean
  taskFilesProblems: string[]
  stages: StageReport
  /** What failed, in words, for the run's result; empty when the task is as a task of the three steps must be. */
  problems: string[]
}

export function taskVerdict(input: {
  stage: string
  entries: readonly FolderEntry[]
  events: readonly TaskEventRow[]
  /** PR triage has the task identity file and stage outputs, with no build to document. */
  reviewFixture?: boolean
  /** A factory's own stages stand on the three steps in its own order: `factoryWalk` reports them. */
  ownStages?: boolean
}): Verdict {
  const check = taskFilesCheck(input.entries, input.reviewFixture ? "plan" : input.stage)
  const stages = stageReport(input.events)
  const problems = [
    ...check.problems.map((p) => `task files: ${p}`),
    ...(!stages.inOrder && !input.ownStages ? ["stages entered out of order"] : []),
    ...(stages.missing.length > 0 && !input.ownStages
      ? [`steps never entered: ${stages.missing.join(", ")}`]
      : []),
  ]
  return {
    taskFiles: check.ok,
    taskFilesProblems: check.problems,
    stages,
    problems,
  }
}

/** The words of `build done`'s refusal while a card is open or a Done means step never ran green. */
export const BUILD_NOT_READY = "The build is not ready for Verify"

/**
 * How the build went, beyond where it ended: the person's checklist moves only on the agent's ticks,
 * so a `build done` refused for open cards means the build did not tick and record as it went
 * (15.0–15.1.0 shipped green that way). Refused with every card ticked, for a step that still needs its
 * check, the gate did its work: the agent runs that check. And the final review must show the change it
 * asks about.
 */
export function buildProgressProblems(input: {
  sessionLogs: readonly string[]
  finalReviewFiles: number | null
}): string[] {
  // Keep the counts from a refusal after the disposable transcript is gone.
  const refused = input.sessionLogs.find(
    (text) =>
      text.includes(BUILD_NOT_READY) && !text.includes(`${BUILD_NOT_READY}: 0 card(s) open`),
  )
  const counts = refused?.match(
    /The build is not ready for Verify: \d+ card\(s\) open, \d+ Done means step\(s\) never ran green\./,
  )?.[0]
  return [
    ...(refused ? [counts ?? "`build done` was refused for open cards or unproven steps"] : []),
    ...(input.finalReviewFiles === 0
      ? ["the final review's Code view listed no changed files"]
      : []),
  ]
}

// ---------------------------------------------------------------------------- the Plan's gate

type GateRow = { decision?: string; settled?: boolean; locked?: string | null; opened?: number }

/**
 * The Plan's gate is open and undecided: the person is reading it, so a planner that ended its turn
 * is not prompted again until they decide. An open gate reads `decision: "pending"`.
 */
export function planBeingRead(row: { action: string | null; gate?: GateRow | null }): boolean {
  return (
    row.action === "review" &&
    row.gate != null &&
    (row.gate.decision ?? "pending") === "pending" &&
    row.gate.settled !== true
  )
}

/**
 * The person reads the Plan for a while: Approve is due once the gate has been open for `readMs`.
 */
export function planApprovalDue(
  row: { action: string | null; gate?: GateRow | null },
  now: number,
  readMs: number,
): boolean {
  if (row.action !== "review" || !row.gate) return false
  return now - (row.gate.opened ?? now) >= readMs
}

/** The reasons Approve was locked, and how long: it is waited for, and fails only when it never opens. */
export class LockWatch {
  private seen = new Map<
    string,
    { reason: string; firstSeen: number; lastSeen: number; done: number; since: number | null }
  >()
  constructor(private limitMs: number) {}

  /** One poll of the task list. Returns a failure message when one lock has held past the limit. */
  observe(rows: readonly { id: string; gate?: GateRow | null }[], now: number): string | null {
    const active = new Set<string>()
    let failure: string | null = null
    for (const row of rows) {
      const gate = row.gate
      if (gate?.decision !== "pending" || gate.settled === true || !gate.locked) continue
      const key = `${row.id}|${gate.locked.replace(/\d+(?:\.\d+)?/g, "N")}`
      active.add(key)
      const entry = this.seen.get(key)
      if (entry === undefined)
        this.seen.set(key, {
          reason: gate.locked,
          firstSeen: now,
          lastSeen: now,
          done: 0,
          since: now,
        })
      else {
        entry.lastSeen = now
        entry.since ??= now
      }
      const held = now - (this.seen.get(key)?.since ?? now)
      if (held > this.limitMs && failure === null)
        failure = `Approve stayed locked for ${Math.round(held / 60_000)} min: ${gate.locked}`
    }
    for (const [key, entry] of this.seen)
      if (!active.has(key) && entry.since !== null) {
        entry.done += entry.lastSeen - entry.since
        entry.since = null
      }
    return failure
  }

  list(): { reason: string; firstSeen: string; lastSeen: string; seconds: number }[] {
    return [...this.seen.values()].map((e) => ({
      reason: e.reason,
      firstSeen: iso(e.firstSeen),
      lastSeen: iso(e.lastSeen),
      seconds: Math.round((e.done + (e.since === null ? 0 : e.lastSeen - e.since)) / 1000),
    }))
  }
}

/**
 * --strict-stop: the planner owns the Plan until the person approves it. A session that ends while
 * the Plan is still open stopped early; null when that is not so.
 */
export function plannerStopProblem(row: { stage: string }): string | null {
  if (row.stage === "plan")
    return "the planner ended its turn at the Plan step, before the person decided; no follow-up prompt was sent"
  return null
}

// ---------------------------------------------------------------------------- the final approval

/** What the simulated person does when the build agent's turn ends at the final approval. */
export type FinalTurn =
  /** Nothing waits on the person: the next turn is the agent's (it records the approval, or goes on). */
  | { kind: "wake" }
  /** The person has not decided yet: the App's approval is on its way, and a turn now only asks again. */
  | { kind: "wait" }
  /** The App refused the approval for a reason the agent can act on: the person relays it, once. */
  | { kind: "relay"; words: string }
  /** Nothing can move: the run fails here, with the reason, instead of spending turns. */
  | { kind: "stuck"; reason: string }

/** The App's refusal of the final approval, and which opening of the gate it was about. */
export type FinalRefusal = { message: string; opened: number | undefined }

/**
 * The final approval is decided in the App, not in the chat. A run once woke its build agent five
 * times at this gate with a fixed "go with your recommendation", which is not an approval: each wake
 * ran `gate decide approve --asked`, was refused, and asked again, at 1.5 million input tokens a
 * wake, because the App's own approval was refused and nobody looked. While the gate is open and
 * undecided the person waits for the App; when the App refused, they pass its words on once; the
 * same refusal of the same gate after that wake is a stuck run. A refusal of an earlier opening of
 * the gate (the agent rechecked, and the gate came back) is not the gate's answer now.
 */
export function finalGateTurn(
  row: { action: string | null; gate?: GateRow | null },
  waitedMs: number,
  limitMs: number,
  refusal: FinalRefusal | null,
  relayed: FinalRefusal | null,
): FinalTurn {
  const open =
    row.action === "final" && row.gate?.decision === "pending" && row.gate.settled !== true
  if (!open) return { kind: "wake" }
  if (refusal !== null && refusal.opened === row.gate?.opened) {
    if (relayed?.message === refusal.message && relayed.opened === refusal.opened)
      return {
        kind: "stuck",
        reason: `the App refused the final approval again after the agent was told why: ${refusal.message}`,
      }
    return {
      kind: "relay",
      words: `The App would not take my approval: ${refusal.message} Please carry on.`,
    }
  }
  if (waitedMs >= limitMs)
    return {
      kind: "stuck",
      reason: `the final Review stayed open for ${Math.round(limitMs / 1000)} s and no approval was tried`,
    }
  return { kind: "wait" }
}

// ---------------------------------------------------------------------------- a Your call

export type YourCallAnswer = {
  taskId: string
  item: string
  letter: "A" | "B"
  kind: "agree" | "change"
}

/**
 * The simulated person's answer to a Your call of the Plan (a decision with `late: true`, its two
 * options A and B): the agent's recommendation, through the App's own item route. A is an
 * agreement; B asks for the change, which turns the approval into Send changes: the planner folds
 * it in and opens the gate again. Only on an open Plan gate of the fixture's own task.
 */
export function yourCallResponder(
  project: string,
  api: (path: string, init?: RequestInit) => Promise<Response>,
) {
  const answered = new Set<string>()
  return async (taskId: string): Promise<YourCallAnswer[]> => {
    if (!taskId.startsWith(`${project}~`)) return []
    const detail = (await (await api(`/api/tasks/${encodeURIComponent(taskId)}`)).json()) as {
      task: { stage: string; gate?: GateRow | null; items?: Item[] }
    }
    const { stage, gate } = detail.task
    if (stage !== "plan" || !gate || gate.decision !== "pending" || gate.settled === true) return []
    const done: YourCallAnswer[] = []
    for (const item of flattenItems(detail.task.items ?? [])) {
      if (item.call === undefined || item.state !== "open") continue
      const key = JSON.stringify([taskId, item.id, item.digest ?? null])
      if (answered.has(key)) continue
      const letter = item.call.recommended === 1 ? "B" : "A"
      const kind = letter === "A" ? "agree" : "change"
      const reply = await api(`/api/tasks/${encodeURIComponent(taskId)}/interaction/turn/item`, {
        method: "POST",
        body: JSON.stringify({ item: item.id, seen: item.digest, answer: { kind, note: letter } }),
      })
      if (!reply.ok)
        throw new Error(`Your call ${item.id} answer ${letter} returned HTTP ${reply.status}`)
      answered.add(key)
      done.push({ taskId, item: item.id, letter, kind })
    }
    return done
  }
}

/** Answer every question that is ready now, focus after focus, as a person works through a batch. */
export async function answerAll<T>(
  answerOne: (taskId: string) => Promise<T | null>,
  taskId: string,
  cap = 12,
): Promise<T[]> {
  const done: T[] = []
  for (let n = 0; n < cap; n++) {
    const answered = await answerOne(taskId)
    if (answered === null) break
    done.push(answered)
  }
  return done
}
