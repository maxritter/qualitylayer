// What a waiting task asks of the person, as its first row says it: one request in a few words, the same
// in one or two where the window is narrow, and the one button that helps. On the page that holds the
// decision itself nothing is said twice.

import type { TaskAttention } from "../../interaction/contracts.ts"
import type { StageTab } from "../model.ts"

export type AskWords = {
  words: string
  /** Said instead where the whole does not fit. */
  short: string
  action: string | null
  tone: "amber" | "danger" | "neutral"
}

/** Where the person reads now: the step on the page, the factory's stage, and whether its decision is there. */
export type ReadsNow = {
  viewed: string | null
  stage: string | null
  approving: boolean
  /** The agent that asks the open questions in its own window: they are answered there, and only read here. */
  askedIn?: string | undefined
  /** The agent's panel is open in front: what starts or continues the agent stands there. */
  besideAgent?: boolean
}

const SHORT: Partial<Record<TaskAttention["kind"], string>> = {
  permission: "Permission",
  "undelivered-wake": "Wake-up",
  "build-start": "Ready",
  "session-stalled": "Stopped",
  "factory-blocked": "Blocked",
  "factory-readiness": "Setup",
}
const DANGER = new Set<TaskAttention["kind"]>(["session-stalled", "factory-blocked"])
/** What the agent's panel has a button of its own for. */
const STARTED_THERE = new Set<TaskAttention["kind"]>(["build-start", "session-stalled"])

/** The step whose page holds each approval. */
const APPROVAL_STEP: Partial<Record<TaskAttention["kind"], string>> = {
  "plan-approval": "plan",
  "plan-unwritten": "plan",
  "verify-approval": "verify",
}

function decidedHere(
  { kind, target }: TaskAttention,
  { viewed, stage, approving }: ReadsNow,
): boolean {
  // The approval says itself how many calls are left.
  if (kind === "plan-calls") return approving && viewed === "plan"
  if (kind !== "factory-gate")
    return APPROVAL_STEP[kind] !== undefined && APPROVAL_STEP[kind] === viewed
  if (target.surface === "factory-stage") return target.stageId === stage
  return target.surface === "change-review" && viewed === "verify"
}

/** The step that waits for a decision, by the name its tab has. */
function waitingStep({ kind, target }: TaskAttention, tabs: readonly StageTab[]): string | null {
  if (target.surface === "factory-stage")
    return tabs.find(({ stageId }) => stageId === target.stageId)?.label ?? null
  const step = kind === "factory-gate" ? "verify" : APPROVAL_STEP[kind]
  // A factory's own stages stand under one of the three steps too: the last of them is the step itself.
  const under = tabs.filter((tab) => tab.step === step && !tab.skipped)
  return (under.find(({ executing }) => executing) ?? under.at(-1))?.label ?? null
}

/** "Running gh pr create" is what the agent waits to do: it asks to run it. */
const ASKS_TO = [
  ["Running ", "Asks to run "],
  ["Editing ", "Asks to edit "],
  ["Writing ", "Asks to write "],
  ["Reading ", "Asks to read "],
] as const

function permissionWords(summary: string): string {
  const doing = summary.replace(/^Permission · /, "")
  const verb = ASKS_TO.find(([from]) => doing.startsWith(from))
  if (verb) return `${verb[1]}${doing.slice(verb[0].length)}`
  return doing === summary ? "Asks for permission" : `Asks for permission: ${doing}`
}

/** What some kinds say in this row; the others say their own summary. */
const SAID: Partial<Record<TaskAttention["kind"], (summary: string) => string>> = {
  questions: (summary) =>
    summary.replace(/^Question waiting$/, "A question for you").replace(/ waiting$/, " for you"),
  permission: permissionWords,
  // Its button says the rest.
  "build-start": () => "Ready to build",
}

const inAgentsWindow = (summary: string, agent: string): string =>
  `${summary.replace(/ waiting$/, "").replace(/^Question$/, "A question")} in ${agent}`

const shortOf = ({ kind, summary }: TaskAttention): string =>
  kind === "questions" ? summary.replace(/ waiting$/, "") : (SHORT[kind] ?? "Your turn")

/** What stands in the row, or null where the page's own decision says it already. */
export function askWords(
  attention: TaskAttention,
  reads: ReadsNow,
  tabs: readonly StageTab[],
): AskWords | null {
  const { kind, summary, actionLabel, urgent } = attention
  const short = shortOf(attention)
  const tone = urgent ?? (DANGER.has(kind) ? "danger" : "amber")
  if (kind === "questions" && reads.askedIn !== undefined)
    return {
      words: inAgentsWindow(summary, reads.askedIn),
      short,
      // The page in view says the same, and nothing here can answer.
      action:
        attention.target.surface === "step" && attention.target.step === reads.viewed
          ? null
          : "Show",
      tone,
    }
  const approves = kind in APPROVAL_STEP || kind === "factory-gate"
  if (decidedHere(attention, reads))
    // The decision asks for the Plan right beside it; that there is none is said here.
    return kind === "plan-unwritten" ? { words: summary, short, action: null, tone } : null
  const step = approves ? waitingStep(attention, tabs) : null
  if (step !== null) return { words: `${step} waits for you`, short, action: `Open ${step}`, tone }
  const action = reads.besideAgent && STARTED_THERE.has(kind) ? null : actionLabel
  return { words: SAID[kind]?.(summary) ?? summary, short, action, tone }
}
