// The events an automation can ask for: the ten public names, and the one table that turns a
// record of the task log into one of them. Internal bookkeeping maps to nothing.

import { folderDoc } from "../docs/names.ts"
import { STAGE_ORDER, transitions } from "../task/stages.ts"

/** The public events, in the order the docs list them. */
export const PUBLIC_EVENTS = [
  "task.created",
  "task.step_changed",
  "question.asked",
  "question.answered",
  "approval.requested",
  "approval.decided",
  "task.verified",
  "task.shipped",
  "task.merged",
  "task.archived",
] as const

export type PublicEvent = (typeof PUBLIC_EVENTS)[number]

export function isPublicEvent(name: unknown): name is PublicEvent {
  return typeof name === "string" && (PUBLIC_EVENTS as readonly string[]).includes(name)
}

/**
 * A public event with what it says of its own: the payload's `data`. A question's words are not in
 * the log (its record holds the id), so the payload reads them for `questionIds`.
 */
export type Mapped = {
  event: PublicEvent
  data: Record<string, unknown>
  questionIds?: string[]
}

/** The steps a payload names, and a shipped task. A Chat and an abandoned task are not steps. */
export const STEPS = ["plan", "implement", "verify", "shipped"] as const

const isStep = (value: unknown): value is (typeof STEPS)[number] =>
  typeof value === "string" && (STEPS as readonly string[]).includes(value)

/** The names the stage table moves a task by: each of them is written as `{event, from, to}`. */
const STEP_CHANGES: ReadonlySet<string> = new Set(
  Object.values(transitions).flatMap((moves) => Object.keys(moves)),
)

const isStage = (value: unknown): value is string =>
  typeof value === "string" && (STAGE_ORDER as readonly string[]).includes(value)

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null

/** The two approvals: the Plan's document and the final one in Verify. Any other gate is no public approval. */
function approvalOf(target: unknown): "plan" | "verify" | null {
  if (target === "final") return "verify"
  return target === folderDoc("plan") ? "plan" : null
}

/**
 * A question that names a gate and no item is the approval's own: `approval.requested` and
 * `approval.decided` tell that story, so its record sends no question event. A gate's per-item
 * question (it names the gate and an item) is a real question and keeps both.
 */
const ofApproval = (record: Record<string, unknown>): boolean =>
  typeof record.gate === "string" &&
  record.gate !== "" &&
  (typeof record.item !== "string" || record.item === "")

function questionIdsOf(record: Record<string, unknown>): string[] {
  if (ofApproval(record)) return []
  const ids = Array.isArray(record.ids) ? record.ids : [record.id]
  return ids.filter((id): id is string => typeof id === "string" && id !== "")
}

type LogRecord = Record<string, unknown>
type Mapper = (record: LogRecord) => Mapped | readonly Mapped[] | null

const number = (value: unknown, otherwise: number): number =>
  typeof value === "number" ? value : otherwise

function questionAsked(record: LogRecord): Mapped | null {
  const questionIds = questionIdsOf(record)
  return questionIds.length === 0 ? null : { event: "question.asked", data: {}, questionIds }
}

function questionAnswered(record: LogRecord): Mapped | null {
  const questionIds = questionIdsOf(record)
  return questionIds.length === 0
    ? null
    : { event: "question.answered", data: {}, questionIds: questionIds.slice(0, 1) }
}

function gateOpened(record: LogRecord): Mapped | null {
  const gate = approvalOf(record.target)
  return gate === null ? null : { event: "approval.requested", data: { for: gate } }
}

function gateDecided(record: LogRecord): Mapped | null {
  const gate = approvalOf(record.target)
  const decision = record.decision
  return gate === null || (decision !== "approved" && decision !== "changes")
    ? null
    : { event: "approval.decided", data: { for: gate, decision } }
}

/** A move between stages: out of a Chat is the task's creation, between two steps a step change. */
function stepChanged(record: LogRecord): Mapped | null {
  if (!isStage(record.from) || !isStage(record.to)) return null
  if (record.from === "chat") return isStep(record.to) ? { event: "task.created", data: {} } : null
  if (!isStep(record.from) || !isStep(record.to)) return null
  return { event: "task.step_changed", data: { from: record.from, to: record.to } }
}

/** One short mapper per record name of the task log; a name that is no entry is looked at as a stage move. */
const MAPPERS: ReadonlyMap<string, Mapper> = new Map<string, Mapper>([
  [
    "task_created",
    (r) => (r.type === "chat" || r.type === "review" ? null : { event: "task.created", data: {} }),
  ],
  ["question_asked", questionAsked],
  ["question_answered", questionAnswered],
  ["gate_opened", gateOpened],
  // Verify turned to the person: its checks passed and the final approval waits for them. The final
  // gate opens without `gate open`, so this one record stands for both.
  [
    "verify_ready",
    (r) => [
      { event: "task.verified", data: { round: number(r.round, 1) } },
      { event: "approval.requested", data: { for: "verify" } },
    ],
  ],
  ["gate_decided", gateDecided],
  ["task_shipped", (r) => ({ event: "task.shipped", data: { slices: number(r.slices, 0) } })],
  [
    "task_merged",
    (r) => ({
      event: "task.merged",
      data: { url: text(r.url) ?? "", number: number(r.number, 0) },
    }),
  ],
  ["archived", () => ({ event: "task.archived", data: {} })],
])

/**
 * The public events a record of the task log stands for, none when it is bookkeeping. A Chat is
 * not announced when it is made; it is when it becomes a task, however it does (so a move out of a
 * Chat is `task.created`, never a step change). No answer, comment or word of the person is ever
 * copied from a record into the data: only what the Plan lists.
 */
export function publicEventsOf(record: LogRecord): readonly Mapped[] {
  const name = record.event
  if (typeof name !== "string") return []
  const mapper = MAPPERS.get(name)
  const mapped =
    mapper !== undefined ? mapper(record) : STEP_CHANGES.has(name) ? stepChanged(record) : null
  if (mapped === null) return []
  return "event" in mapped ? [mapped] : mapped
}
