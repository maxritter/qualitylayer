import { limitWords } from "../core/interaction-shell/status.ts"
import type { Liveness } from "../core/live/liveness.ts"
import type { Status, StatusInput, StatusMaker } from "./live-status.ts"

function stoppedLivenessStatus(
  name: string,
  why: Extract<Liveness, { state: "stopped" }>["why"],
  resume: string,
  make: StatusMaker,
): Status {
  const short = why === "ended" ? "Session ended" : `${name} quit`
  return make({
    state: "stopped",
    command: why === "interrupted" ? null : resume,
    row: {
      mark: "stop",
      words: why === "interrupted" ? "Stopped · type to go on" : `${short} · continue with QL`,
      tone: "amb",
      group: "you",
    },
  })
}

export function stoppedOrBlockedStatus(opts: {
  task: StatusInput
  name: string
  liveness: Liveness
  resume: string
  now: number
  make: StatusMaker
}): Status | null {
  const { task, name, liveness, resume, now, make } = opts
  if (liveness.state === "stopped") return stoppedLivenessStatus(name, liveness.why, resume, make)
  const limit = task.live?.signals?.limit
  if (limit != null) {
    const words = limitWords(limit, now)
    // With a resume planned it goes on by itself and asks for nothing.
    if (limit.resumeAt != null)
      return make({
        state: "quiet",
        command: null,
        row: { mark: "quiet", words: words.row, tone: null, group: "running" },
      })
    return make({
      state: "your-move",
      command: resume,
      row: { mark: "you", words: words.row, tone: "amb", group: "you" },
    })
  }
  if (liveness.state === "permission") {
    return make({
      state: "your-move",
      row: { mark: "you", words: `Allow it in ${name}`, tone: "amb", group: "you" },
    })
  }
  return null
}
