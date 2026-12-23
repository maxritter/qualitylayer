// What a step page can do in the App, as the task's page hands it over. In plain mode
// there is none: the page draws the same parts without a control that acts.

import type { ItemAnswer } from "../../core/items.ts"
import type { Evidence } from "../api.ts"
import type { ClipboardCopy } from "../clipboard.ts"
import type { ExportWriter } from "../export/ExportCard.tsx"
import type { QuestionActions } from "../FocusQuestion.tsx"
import type { ReaderMark } from "../reader/DocReader.tsx"

export type StepLive = {
  exportFile?: ExportWriter
  exportContext?: { title: string; recordedDecision: string }
  /** Words selected on the page: the quick field opens there and sends to the task's session. */
  mark?: (mark: ReaderMark) => void
  /** The Markdown the page draws, whose hash names the revision a mark was made on. */
  markSource?: string
  /** Pick an answer for an item (or Undo with null): saved as a draft, sent with the step's decision. */
  answer: (id: string, answer: ItemAnswer | null) => void
  /** The Plan's approval: Approve, or Send N changes. */
  decide: (decision: "approved" | "changes") => void
  /** Answer the build's question (a need), change an earlier answer: the question card's own actions. */
  question: QuestionActions
  /** "Done, it's set" for a need of the build, with the person's note; false when it did not go. */
  setNeed: (forTask: string, note: string) => Promise<boolean>
  copy: ClipboardCopy
  /** The task folder on disk, for Copy path. */
  dir: string
  /** What the step title's Copy menu adds to the document's own copies. */
  copyDoc?: {
    /** The task's branch, for Copy branch name; null when it has none. */
    branch: string | null
    /** The prompt that starts the build in any agent, once the Plan is approved. */
    forAgent?: string
    /** A feature or bug-fix task's Plan: its Markdown copy says what the Plan export writes. */
    planExport: boolean
  }
  loadArtifact: (name: string) => Promise<string>
  /** A document of the task folder as Markdown: the agents' file, which Copy for an agent adds. */
  loadDoc?: (name: string) => Promise<string>
  loadEvidence: (name: string) => Promise<Evidence>
  /** A record's text, read-only: a text file under evidence/. */
  loadRecord: (evidence: string) => Promise<string>
  /** Open an artifact full size; the artifact page takes it once it lands. */
  openArtifact?: (name: string) => void
  /** Switch the right rail to the Agent tab (Conversation/Terminal) when stopped. */
  onOpenAgent?: () => void
  theme: string
  /** A decision is on its way: the main buttons wait. */
  busy: boolean
}
