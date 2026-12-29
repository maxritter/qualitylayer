import type { Stage } from "../core/task/stages.ts"
import type { TaskSummary } from "./api.ts"
import { fixingVerify, isEarlier, personVerify } from "./model-core.ts"
import { askingYou } from "./model-lists.ts"
import { docWords, notesWorking } from "./model-views.ts"
import { shippedWord } from "./shell/lines.ts"

const STAGE_WORDS: Partial<Record<Stage, string>> = {
  chat: "Chat",
  plan: "Plan",
  implement: "Implement",
  verify: "Verify",
  abandoned: "abandoned",
}

// Each rule names the task's short stage, or passes it on to the next rule.
const STAGE_SHORT_RULES: ((task: TaskSummary) => string | null)[] = [
  (task) => (task.stage === "chat" ? (task.type === "review" ? "Review" : "Chat") : null),
  (task) => (task.action === "implement" ? "Implement" : null),
  (task) => (isEarlier(task) ? "earlier workflow" : null),
  (task) => (task.handedBack !== undefined ? "handed back" : null),
  (task) => (fixingVerify(task) ? "fixing" : null),
  (task) => (personVerify(task) && notesWorking(task) ? "changes" : null),
]

export function stageShort(task: TaskSummary): string {
  for (const rule of STAGE_SHORT_RULES) {
    const word = rule(task)
    if (word !== null) return word
  }
  return task.stage === "shipped"
    ? (task.closing?.shipped ?? "shipped")
    : (STAGE_WORDS[task.stage] ?? task.stage)
}

export function momentOf(task: TaskSummary, now = Date.now()): string {
  const gate =
    task.gate !== null && task.gate.decision === "pending" && !task.gate.settled
      ? `${task.gate.target}@${task.gate.opened}`
      : ""
  const asking = askingYou(task, now) ? String(task.session?.since ?? 0) : ""
  return [task.stage, task.action ?? "", gate, asking].join(":")
}

const needLine = (n: number, before: string) =>
  `${n} ${n === 1 ? "item needs" : "items need"} you before ${before}.`

function taskNotificationFor(
  task: TaskSummary,
  on: { gateOpened: boolean; taskFinished: boolean },
): { title: string; body: string } | null {
  const items = task.openItems ?? 0
  if (on.gateOpened && task.action === "review") {
    return {
      title: `${task.title}: ${(docWords(task.gate?.target ?? "") ?? "the document").replace(/^the /, "").replace(/^./, (c) => c.toUpperCase())} ready`,
      body:
        items > 0 ? needLine(items, "the build starts") : "Read it and approve to start the build.",
    }
  }
  if (on.gateOpened && task.action === "final") {
    return {
      title: `${task.title} needs your review`,
      body: [
        task.iterations > 0 ? "Every check passed." : "",
        items > 0 ? needLine(items, "it ships") : "Read the change and approve.",
      ]
        .filter(Boolean)
        .join(" "),
    }
  }
  if (on.taskFinished && task.stage === "shipped") {
    return {
      title: `${task.title} ${shippedWord(task).toLowerCase()}`,
      body: task.closing?.how !== undefined ? `${task.closing.how}.` : `${shippedWord(task)}.`,
    }
  }
  return null
}

export function notificationsFor(
  before: Map<string, string>,
  now: Map<string, string>,
  tasks: TaskSummary[],
  on: { gateOpened: boolean; taskFinished: boolean },
): { title: string; body: string }[] {
  const out: { title: string; body: string }[] = []
  for (const task of tasks) {
    if (before.get(task.id) === now.get(task.id)) continue
    const note = taskNotificationFor(task, on)
    if (note !== null) out.push(note)
  }
  return out
}
