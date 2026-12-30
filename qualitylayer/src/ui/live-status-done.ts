import type { Status, StatusInput, StatusMaker } from "./live-status.ts"
import { isClosed } from "./model.ts"
import { openLine, openWaits, shippedWord, staysOpen } from "./shell/lines.ts"

const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })

function shippedPullRequestStatus(
  task: StatusInput,
  pullRequest: string,
  make: StatusMaker,
): Status {
  const waits = openWaits(task)
  return make({
    state: "done",
    row: {
      mark: waits ? "you" : staysOpen(task) ? "quiet" : "done",
      words: pullRequest,
      tone: waits ? "amb" : null,
      group: waits ? "you" : staysOpen(task) ? "running" : "shipped",
    },
  })
}

function shippedStatus(task: StatusInput, make: StatusMaker): Status {
  const pullRequest = openLine(task)
  if (pullRequest !== null) return shippedPullRequestStatus(task, pullRequest, make)
  const shippedOn = Date.parse(task.closing?.shipped ?? "")
  const at = task.shipped?.approvedAt ?? null
  const word = shippedWord(task)
  if (at === null && !Number.isNaN(shippedOn)) {
    const day = new Date(shippedOn).toLocaleDateString([], { day: "numeric", month: "short" })
    return make({
      state: "done",
      row: { mark: "done", words: `${word} · ${day}`, tone: null, group: "shipped" },
    })
  }
  const when = at != null ? clock(at) : null
  const label = when !== null ? `${word} · ${when}` : word
  return make({
    state: "done",
    row: { mark: "done", words: label, tone: null, group: "shipped" },
  })
}

/** An archived, shipped, closed or handed-back task: nothing waits on it. */
function endedStatus(task: StatusInput, make: StatusMaker): Status | null {
  if (task.archived) {
    return make({
      state: "done",
      row: { mark: "done", words: "Archived", tone: null, group: "shipped" },
    })
  }
  if (task.stage === "shipped") return shippedStatus(task, make)
  if (isClosed(task) || task.handedBack !== undefined) {
    const words =
      task.handedBack !== undefined ? "Handed back · a ready prompt" : "Closed without shipping"
    return make({
      state: "done",
      row: { mark: "done", words, tone: null, group: "shipped" },
    })
  }
  return null
}

/** A factory's own stage waits at its gate: its page takes the decision. */
function stageGateStatus({ factory }: StatusInput, make: StatusMaker): Status | null {
  if (!factory?.gate) return null
  const stage = factory.stageLabel ?? "The stage"
  return make({
    state: "needs-you",
    target: { kind: "view", view: `stage:${factory.stageId ?? ""}` },
    row: { mark: "you", words: `${stage} · your decision`, tone: "amb", group: "you" },
  })
}

function buildStartStatus(task: StatusInput, resume: string, make: StatusMaker): Status | null {
  if (task.action !== "implement") return null
  return make({
    state: "your-move",
    command:
      (
        task.implementStart?.agents.find((a) => a.agent === task.session?.agent) ??
        task.implementStart?.agents[0]
      )?.prompt ?? resume,
    row: { mark: "you", words: "Your move · start the build", tone: "amb", group: "you" },
  })
}

export function doneOrImplementStatus(
  task: StatusInput,
  resume: string,
  make: StatusMaker,
): Status | null {
  return (
    endedStatus(task, make) ?? stageGateStatus(task, make) ?? buildStartStatus(task, resume, make)
  )
}
