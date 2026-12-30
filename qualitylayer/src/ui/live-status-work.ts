import { ownStageName } from "../core/factory-runtime/stage-hold.ts"
import { drawsPage } from "../core/stop/drawing.ts"
import type { Status, StatusInput, StatusMaker } from "./live-status.ts"
import { agentsAtWork } from "./live-status.ts"
import { notesWorking, personVerify } from "./model.ts"

function personVerifyWorkWords(task: StatusInput): string {
  if (notesWorking(task)) return "Making your changes"
  if (task.reviewFix === "fix") return "Fixing open items"
  if (task.reviewFix === "judge") return "Checking the fix"
  return "Preparing your review"
}

function planOrDefaultWorkWords(task: StatusInput): string {
  const reading = (task.helpers ?? []).some((h) => h.kind !== "review" && h.state !== "done")
  if (reading) return "Reading the code"
  if (task.stage === "plan")
    return task.type === "bugfix" ? "Reproducing the bug" : "Writing the Plan"
  return "Working"
}

function workWords(task: StatusInput): string {
  if (task.stage === "chat")
    return (
      task.live?.signals?.tool?.words ?? (task.type === "review" ? "Reviewing" : "Working in Chat")
    )
  if (task.stage === "plan" && task.live?.signals?.tool != null) return task.live.signals.tool.words
  if (task.stage === "implement") return "Building"
  if (task.stage === "verify") return personVerify(task) ? personVerifyWorkWords(task) : "Checking"
  return planOrDefaultWorkWords(task)
}

/** The words for a factory's own stage: its name, never the Standard step it stands for. */
function stageWords(task: StatusInput): string {
  const own = ownStageName(task.factory)
  return own === null ? workWords(task) : `Working on ${own}`
}

export function workingStatus(task: StatusInput, now: number, make: StatusMaker): Status {
  const words = drawsPage(task, now) ? "Drawing the page" : stageWords(task)
  const agents = agentsAtWork(task, now)
  return make({
    state: "working",
    row: {
      mark: "agent",
      words: agents > 0 ? `${words} · ${agents} ${agents === 1 ? "agent" : "agents"}` : words,
      tone: null,
      group: "running",
    },
  })
}
