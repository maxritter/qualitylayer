import { flowStepOf } from "../core/flow.ts"
import { flattenItems } from "../core/items.ts"
import { type LiveSignals, livenessOf } from "../core/live/liveness.ts"
import type {
  AnsweredQuestion,
  Heartbeat,
  QuestionAbout,
  QuestionChoice,
} from "../core/task/question.ts"
import type { TaskDetail } from "./api.ts"
import type { ArtifactPreviewProps } from "./artifact/ArtifactPreview.tsx"
import { aheadWords, ordered, useQuestionCard } from "./focus-question-hooks.ts"
import { useNow } from "./hooks.ts"
import { agentInfo, fileOf, pendingGate, viewedStep } from "./model.ts"
import { sectionWords } from "./section-words.ts"
import { stripAnswered } from "./turn/members.ts"

export { aheadWords, ordered, useQuestionCard }

export type Asked = NonNullable<TaskDetail["question"]>

/** How long the receipt of an answer keeps the next question's place, waiting for the agent. */
export const ANSWERED_STAYS_MS = 20_000
const WAIT_STALE_MS = 60_000
const RERUN_GRACE_MS = 15_000

/** What the card shows: the question that waits, or the answer given a moment ago. */
export type Focus =
  | { kind: "asking"; question: Asked; answered: AnsweredQuestion[] }
  | { kind: "answered"; last: AnsweredQuestion; answered: AnsweredQuestion[] }
  | { kind: "approved"; at: number; by?: string; asked?: string; answered: AnsweredQuestion[] }

export type QuestionAnswer =
  | { choice: number }
  | { choices: number[] }
  | { text: string }
  | { more: true; request?: string }
  | { unsure: true }

/** A corrected answer: one choice, or on a several-answer question its whole set (with own words as one more pick), or words. */
export type ChangedAnswer =
  | { choice: number }
  | { choices: number[]; text?: string }
  | { text: string }

/** What the card sends. Each resolves true when the App took it. */
export type QuestionActions = {
  answer: (answer: QuestionAnswer, files?: File[]) => Promise<boolean | AnsweredQuestion>
  cancel: () => Promise<boolean>
  /** `files` are all the answer carries from now on. */
  change: (
    number: number,
    answer: ChangedAnswer & { id?: string; replaces?: number },
    files?: File[],
  ) => Promise<boolean>
  focus?: (id: string) => Promise<boolean>
  answerRest?: (members: { id: string; choice: number; choices?: number[] }[]) => Promise<boolean>
}

export type OpenDoc = (doc: string, heading?: string) => void

export type FocusQuestionProps = {
  task: TaskDetail
  focus: Focus
  doc: string
  nativePresentation?: string | undefined
  theme: string
  cardRef?: (el: HTMLElement | null) => void
  onOpenDoc: OpenDoc
  actions?: QuestionActions
  fact?: string
  continueCommand?: string
  artifactTask?: ArtifactPreviewProps["task"]
  onOpenArtifact?: (file: string) => void
  onReadDocument?: () => void
  documentName?: string
}

export type Ordered = { choice: QuestionChoice; index: number; recommended: boolean }

export type Phase =
  | { kind: "waiting" }
  | { kind: "looking"; request: string; since: number; lines: string[] }
  | { kind: "ended"; at: number }
  | { kind: "interrupted"; at: number }

function approvedPlan(task: TaskDetail): Extract<Focus, { kind: "approved" }> | null {
  const gate = task.gate
  if (gate == null || gate.target !== fileOf(task, "plan") || gate.decision !== "approved")
    return null
  if (task.stage !== "implement") return null
  if (task.events.some(({ event }) => event === "implement_started")) return null
  return {
    kind: "approved",
    at: gate.decided ?? gate.opened,
    ...(gate.by !== undefined ? { by: gate.by } : {}),
    ...(gate.asked !== undefined ? { asked: gate.asked } : {}),
    answered: task.answeredQuestions ?? [],
  }
}

function onQuestionPage(task: TaskDetail, view: string): boolean {
  const step = viewedStep(view)
  return (
    (step !== null && step === flowStepOf(task.stage)) ||
    view === fileOf(task, "plan") ||
    view === "verify"
  )
}

export function waits(
  beat: Heartbeat | null | undefined,
  id: string | undefined,
  now: number,
): boolean {
  if (beat == null || (id !== undefined && beat.id !== id)) return false
  if (beat.waiting) return now - beat.at < WAIT_STALE_MS
  return now - beat.at < RERUN_GRACE_MS
}

/** The agent works, or the App wakes it right now: it reads the answer without the person. */
export function readsItself(task: TaskDetail, last: AnsweredQuestion, now: number): boolean {
  const signals = task.live?.signals
  if (signals == null) return false
  const { state } = livenessOf(signals, now)
  if (state === "working") return true
  const waking = task.outside == null && now - last.at < ANSWERED_STAYS_MS
  return waking && (state === "turn-end" || state === "quiet")
}

function unread(last: AnsweredQuestion, task: TaskDetail, now: number): boolean {
  if (last.via !== "app" || last.delivered !== false) return false
  return !waits(task.questionWait, last.id, now)
}

/** Nobody reads the answer now: it waits until the person continues the task. */
export const keptFor = (last: AnsweredQuestion, task: TaskDetail, now: number): boolean =>
  unread(last, task, now) && !readsItself(task, last, now)

export function useFocus(task: TaskDetail, view: string): Focus | null {
  const answered = task.answeredQuestions ?? []
  const last = answered.at(-1)
  const onPage = onQuestionPage(task, view)
  const fresh = task.question == null && last !== undefined && onPage
  const now = useNow(fresh)
  if (!onPage) return null
  if (task.question != null) return { kind: "asking", question: task.question, answered }
  const approved = view === fileOf(task, "plan") ? approvedPlan(task) : null
  if (approved !== null) return approved
  if (last === undefined || stripAnswered(task)) return null
  // Beside an open approval only an answer nobody has read yet is worth a word.
  const recent = pendingGate(task) === null && now - last.at < ANSWERED_STAYS_MS
  return recent || unread(last, task, now) ? { kind: "answered", last, answered } : null
}

export function settlesWords(task: TaskDetail, about: QuestionAbout | undefined, item?: string) {
  const itemId = about?.item ?? item
  if (itemId !== undefined) {
    const found = flattenItems(task.items ?? []).find((i) => i.id === itemId)
    if (found !== undefined) return `${found.kindLabel.split(" · ")[0]} · ${found.what}`
  }
  if (about?.section === undefined) return null
  const section = sectionWords(about.section)
  return about.quote !== undefined ? `${section} · ${about.quote}` : section
}

export function reviewCount(task: TaskDetail, question: Asked): string {
  if (question.item === undefined) return "last question"
  const approval = question.gate === "final" ? "Approve the change?" : "Approve the Plan?"
  const checks = flattenItems(task.items ?? []).filter((item) => item.kind === "confirm")
  const at = checks.findIndex((item) => item.id === question.item)
  return at >= 0 ? `check ${at + 1} of ${checks.length}, then ${approval}` : `then ${approval}`
}

export const hhmm = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })

export const agentName = (task: TaskDetail, agent: string | undefined) =>
  agentInfo(agent ?? task.outside?.agent ?? task.session?.agent).name

export function phaseOf(
  question: Asked,
  beat: Heartbeat | null | undefined,
  now: number,
  signals: LiveSignals | null,
): Phase {
  const life = signals !== null ? livenessOf(signals, now) : null
  if (life?.state === "stopped")
    return { kind: life.why === "interrupted" ? "interrupted" : "ended", at: life.at }
  const more = question.more
  if (more !== undefined && more.cancelled === undefined && more.taken !== undefined)
    return { kind: "looking", request: more.request, since: more.taken, lines: more.lines ?? [] }
  const again = beat?.waiting === true && beat.at > (question.stopped?.at ?? 0)
  if (question.stopped !== undefined && !(again && waits(beat, question.id, now)))
    return { kind: "interrupted", at: question.stopped.at }
  const active = life?.state === "working" || life?.state === "quiet" || beat == null
  if (
    !active &&
    !waits(beat, question.id, now) &&
    !(more !== undefined && more.cancelled === undefined)
  )
    return { kind: "ended", at: beat.at ?? question.asked }
  return { kind: "waiting" }
}

export const since = (from: number, now: number) => {
  const s = Math.max(0, Math.round((now - from) / 1000))
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`
}
