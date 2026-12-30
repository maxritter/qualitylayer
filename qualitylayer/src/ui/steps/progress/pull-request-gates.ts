// The factory's gates on a pull request and what its host asks before the merge, as rows of its list.

import { gateDue, gatesNow } from "../../../core/ship/pr-gate-words.ts"
import type { PrGate } from "../../../core/ship/pr-record.ts"
import type { PullRequestLife } from "../../../core/ship/pr-words.ts"
import type { StageItem } from "./items.ts"

const GATE: Record<PrGate["state"], Pick<StageItem, "state" | "word">> = {
  passed: { state: "done" },
  failed: { state: "failed" },
  waiting: { state: "working", word: "not yet" },
  person: { state: "waiting", word: "waits for you" },
}

/** A gate as it stands; what only the person can get further is open with the reason. */
function gateRow({ id, name, state, reason, log }: PrGate, fixing: boolean): StageItem {
  const row = { key: `gate-${id}`, title: name, ...GATE[state] }
  if (state === "person")
    return { ...row, open: true, detail: { text: reason || "Only you can get this further." } }
  const failed = state === "failed"
  return {
    ...row,
    ...(failed && fixing ? { state: "fixing" as const } : {}),
    ...(failed && !fixing && log ? { open: true } : {}),
    ...(reason ? { gist: reason } : {}),
    ...(log ? { detail: { output: log } } : {}),
  }
}

/** The factory's own gates after the builds and the merge: the ones whose turn it is, then those to come. */
export const gateRows = (life: PullRequestLife, fixing: boolean): StageItem[] => [
  ...gatesNow(life).map((gate) => gateRow(gate, fixing)),
  ...(life.gates ?? [])
    .filter((gate) => life.state === "open" && !gateDue(gate, life))
    .map(({ id, name, after }) => ({
      key: `gate-${id}`,
      title: name,
      state: "waiting" as const,
      gist: after === "merge" ? "after the merge" : "after the builds",
    })),
]

export const vetoRows = ({ vetoes = [] }: PullRequestLife): StageItem[] =>
  vetoes.map((veto) => ({
    key: `veto-${veto}`,
    title: veto,
    state: "waiting",
    gist: "before the merge",
  }))
