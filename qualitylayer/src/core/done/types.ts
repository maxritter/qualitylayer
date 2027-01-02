// What `done` says. One reply names one state and one next move; the CLI prints it, the App never
// reads it.

import type { Way } from "../engine-client/contract.ts"
import type { ChatQuestions } from "../task/chat-questions.ts"

export type MissingItem = {
  /** `check:bun run test`, `point:2`, `finding:S1`, `comment:<id>` or `factory:<id>`. */
  id: string
  /** One line; words that are not QualityLayer's are quoted. */
  what: string
  log?: string
  /** May be left with a reason: `done --leave <id> --why "<why>"`. */
  leave: boolean
}

/** A command for the points it proves. */
export type PointCommand = { points: readonly number[]; command: string }

/** One reviewer to start: its brief is a file, and it records its own verdict. */
export type Handout = {
  id: string
  name: string
  brief_file: string
  model?: string
  effort?: string
  minutes?: number
}

export type DoneReply = { task: string; say: string } & (
  | {
      kind: "missing"
      missing: MissingItem[]
      atWork?: string[]
      /** The factory's words for a stage whose work is not this task's own. */
      instructions?: string
      then_do: string
    }
  | {
      kind: "review"
      start: Handout[]
      atWork: string[]
      /** What is known to be missing while somebody still reads. */
      missing?: MissingItem[]
      then_do: string
    }
  | { kind: "waiting"; for: string[]; wait?: string }
  | { kind: "stage"; stage: string; instructions: string; then_do: string }
  | { kind: "ready"; wait?: string; chat_questions?: ChatQuestions }
)

export type DoneOptions = {
  leave?: { what: string; why: string }
  /** What is fixed in another file than the finding names, or was left with a reason before. */
  fixed?: string
  /** Commands that prove points of Done means, run with the checks. */
  prove?: readonly PointCommand[]
  /** A factory's own stage: its attempt, the file that holds what it found, and what did not run. */
  attemptId?: string
  /** This call just entered the stage: its work is still to be done. */
  entered?: true
  output?: string
  notRun?: string
  /** The way the stage at work is left by, or a run is begun with, where the factory has several. */
  way?: Way
}
