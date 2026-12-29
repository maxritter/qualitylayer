import { ownStageName } from "../core/factory-runtime/stage-hold.ts"
import { drawsPage } from "../core/stop/drawing.ts"
import type { Status, StatusInput, StatusMaker } from "./live-status.ts"
import { agentsAtWork } from "./live-status.ts"
import { notesWorking, personVerify } from "./model.ts"

const MIN = 60_000

const minutes = (ms: number) => `${Math.max(1, Math.round(ms / MIN))} min`

function personVerifyWorkWords(task: StatusInput): {
  text: string
  short: string
  meta: string | null
} {
  if (notesWorking(task))
    return { text: "making your changes", short: "Making your changes", meta: null }
  if (task.reviewFix === "fix")
    return { text: "fixing open items", short: "Fixing open items", meta: null }
  if (task.reviewFix === "judge")
    return { text: "checking the fix", short: "Checking the fix", meta: null }
  return { text: "preparing your review", short: "Preparing your review", meta: null }
}

function planOrDefaultWorkWords(task: StatusInput): {
  text: string
  short: string
  meta: string | null
} {
  const reading = (task.helpers ?? []).some((h) => h.kind !== "review" && h.state !== "done")
  if (reading) return { text: "reading the code", short: "Reading the code", meta: null }
  if (task.stage === "plan") {
    return task.type === "bugfix"
      ? { text: "reproducing the bug", short: "Reproducing the bug", meta: null }
      : { text: "writing the Plan", short: "Writing the Plan", meta: null }
  }
  return { text: "working", short: "Working", meta: null }
}

const DRAWING = { text: "drawing the page", short: "Drawing the page", meta: null }

function workWords(task: StatusInput): { text: string; short: string; meta: string | null } {
  if (task.stage === "chat") {
    const text =
      task.live?.signals?.tool?.words ?? (task.type === "review" ? "Reviewing" : "Working in Chat")
    return { text, short: text, meta: null }
  }
  if (task.stage === "plan" && task.live?.signals?.tool != null) {
    const text = task.live.signals.tool.words
    return { text, short: text, meta: null }
  }
  if (task.stage === "implement") return { text: "building", short: "Building", meta: null }
  if (task.stage === "verify")
    return personVerify(task)
      ? personVerifyWorkWords(task)
      : { text: "checking the result", short: "Checking", meta: null }
  return planOrDefaultWorkWords(task)
}

/** The words for a factory's own stage: its name, never the Standard step it stands for. */
function stageWords(task: StatusInput) {
  const own = ownStageName(task.factory)
  return own === null
    ? workWords(task)
    : { text: `working on ${own}`, short: `Working on ${own}`, meta: null }
}

export function workingStatus(
  task: StatusInput,
  name: string,
  now: number,
  make: StatusMaker,
): Status {
  const words = drawsPage(task, now) ? DRAWING : stageWords(task)
  const agents = agentsAtWork(task, now)
  const since = task.session?.since ?? null
  const elapsed = since !== null && now - since >= MIN ? minutes(now - since) : null
  const meta = [
    words.meta,
    agents > 0 ? `${agents} ${agents === 1 ? "agent" : "agents"}` : null,
    elapsed,
  ]
    .filter((part) => part !== null)
    .join(" · ")
  const rowWords = [
    words.short,
    agents > 0 ? `${agents} ${agents === 1 ? "agent" : "agents"}` : null,
  ]
    .filter(Boolean)
    .join(" · ")
  return make({
    state: "working",
    kind: "work",
    icon: "spin",
    agent: name,
    text: words.text,
    short: words.short,
    meta: meta !== "" ? meta : null,
    shortMeta: elapsed,
    row: { mark: "agent", words: rowWords, tone: null, group: "running" },
  })
}
