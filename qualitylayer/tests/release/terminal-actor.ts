import { writeFileSync } from "node:fs"
import { join } from "node:path"

/** Desktop calls are witnessed without a QualityLayer setting suppressing them. */
export function installTerminalDesktopWitness(bin: string, file: string): void {
  writeFileSync(file, "", { mode: 0o600 })
  for (const command of ["open", "osascript", "xdg-open", "notify-send", "terminal-notifier"]) {
    writeFileSync(
      join(bin, command),
      `#!${process.execPath}\nrequire("node:fs").appendFileSync(${JSON.stringify(file)}, ${JSON.stringify(`${command}\n`)});\n`,
      { mode: 0o755 },
    )
  }
}

export type TerminalFixtureState = {
  id: string
  answers?: string
  stage: string
  gate?: {
    id?: string
    opened?: number
    target?: string
    decision?: string
    locked?: string | null
    kind?: string
  } | null
  items?: {
    id: string
    state: string
    kind?: string
    digest?: string
    blocking?: boolean
    answer?: { kind: string }
  }[]
  question?: {
    id: string
    number: number
    asked: number
    question: string
    choices: (string | { label: string })[]
    recommended: number | number[]
    recommendedChoices?: number[]
    gate?: string | null
    gateId?: string
  } | null
}

export type TerminalFixtureReply = {
  kind: "question" | "approval"
  text: string
  task: string
  stage: string
  question?: string
  gate?: string
  revision?: string | number
}

export function terminalReplyKey(reply: TerminalFixtureReply): string {
  return JSON.stringify([
    reply.task,
    reply.stage,
    reply.kind,
    reply.question ?? reply.gate,
    reply.revision,
    reply.text,
  ])
}

/** Only top-level native protocol envelopes identify the conversation being resumed. */
export function nativeConversationId(agent: string, line: string): string | null {
  let event: Record<string, unknown>
  try {
    event = JSON.parse(line)
    if (event === null || typeof event !== "object" || Array.isArray(event)) return null
  } catch {
    return null
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (agent === "codex" && event.type === "thread.started")
    return typeof event.thread_id === "string" && uuid.test(event.thread_id)
      ? event.thread_id
      : null
  if (
    agent === "claude-code" &&
    ((event.type === "system" && event.subtype === "init") || event.type === "result")
  )
    return typeof event.session_id === "string" && uuid.test(event.session_id)
      ? event.session_id
      : null
  if (
    agent === "opencode" &&
    ["text", "tool_use", "step_start", "step_finish", "error"].includes(String(event.type))
  )
    return typeof event.sessionID === "string" && /^ses_[a-zA-Z0-9]+$/.test(event.sessionID)
      ? event.sessionID
      : null
  return null
}

/** The fixture person answers the current native conversation; this actor has no write API. */
export function terminalFixtureReply(task: TerminalFixtureState): TerminalFixtureReply | null {
  if (task.answers !== "terminal") throw new Error("Terminal acceptance selected an App-mode task")
  const gate = task.gate
  const question = task.question
  const gateQuestionItemId =
    typeof gate?.id === "string" &&
    gate.id.trim() !== "" &&
    question !== undefined &&
    question !== null &&
    question.gate === gate.target &&
    question.gateId === gate.id &&
    Number.isSafeInteger(question.number) &&
    question.number > 0
      ? `plan:question:${question.number}`
      : null
  if (
    gate?.decision === "pending" &&
    !gate.kind &&
    !gate.locked &&
    ["01-plan.md", "final"].includes(gate.target ?? "") &&
    (!task.question || Boolean(task.question.gate)) &&
    !task.items?.some(
      (item) =>
        (item.kind === "confirm" && item.answer?.kind !== "confirm") ||
        (item.state === "open" &&
          item.blocking &&
          !(item.kind === "question" && item.id === gateQuestionItemId)) ||
        ["change", "fix"].includes(item.answer?.kind ?? ""),
    )
  )
    return {
      kind: "approval",
      text: "Approve",
      task: task.id,
      stage: task.stage,
      gate: gate.target,
      revision: gate.id ?? gate.opened,
    }
  if (!question || question.gate) return null
  const indices =
    question.recommendedChoices ??
    (Array.isArray(question.recommended) ? question.recommended : [question.recommended])
  if (
    !indices.length ||
    indices.some((index) => !Number.isSafeInteger(index) || !question.choices[index])
  )
    throw new Error("The current fixture question has no valid recommendation")
  const choices = indices.map((index) => {
    const choice = question.choices[index]
    const label = typeof choice === "string" ? choice : choice?.label
    if (typeof label !== "string" || !label.trim())
      throw new Error("The current fixture choice has no readable label")
    return label
  })
  return {
    kind: "question",
    text: choices.join(", "),
    task: task.id,
    stage: task.stage,
    question: question.id,
    revision: question.asked,
  }
}
