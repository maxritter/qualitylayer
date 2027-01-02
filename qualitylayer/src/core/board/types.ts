const CONTEXT_KINDS = ["feedback", "note", "link", "plan", "artifact"] as const

export const isContextKind = (kind: BoardContext["kind"]) => CONTEXT_KINDS.includes(kind)

export type BoardContext = {
  kind: (typeof CONTEXT_KINDS)[number]
  text: string
  source?: string
  ref?: string
  section?: string
  revision?: string
}
export type RemoteTaskBinding = {
  machine: string
  task: string
  repoId: string
  checkout: string
  branch: string
  worktreePath?: string
  landed?: boolean
  shippedCommit?: string
  lastSyncedAt?: number
}

/** What a card's task does now: its slice ("3 of 6"), that slice's words, and since when it works or waits. */
export type BoardLive = { slice?: { at: number; of: number }; now?: string; since?: number }

export type BoardCard = {
  id: string
  title: string
  priority: "high" | "normal" | "low"
  agent: string
  machine?: string
  branch?: string
  allowOriginBehind?: boolean
  remote?: RemoteTaskBinding
  /** The cards this one waits for. */
  dependsOn?: string[]
  /** A part's own repository, by project id. */
  repository?: string
  /** The large change this card is a part of. */
  partOf?: string
  /** Why the person dropped this part: the large change is finished without it. */
  dropped?: string
  /** What sorting asks the person about the idea; `answer` once they said. */
  question?: CardQuestion
  /** A card that may be the same idea. */
  overlaps?: string
  /** The GitHub issue the idea came from. */
  issue?: { url: string; number: number; repository: string }
  /** When an agent or the person looked at the new idea. */
  sorted?: number
  /** Why sorting chose the card's factory, in one sentence. */
  factoryWhy?: string
  context: BoardContext[]
  state: "idea" | "scheduled" | "active" | "needs-you" | "shipped" | "archived" | "failed"
  task?: string
  stage?: string
  status?: string
  error?: string
  updated: number
  shipped?: string
  shippedAt?: number
  landed?: boolean
  /** An approved change that has not landed: no commit holds it yet, or there is none to merge. */
  change?: "uncommitted" | "none"
  /** A version or a topic, for the filter: "2.4". */
  label?: string
  /** The agent that added the idea while it worked on a task, and that task's card. */
  addedBy?: string
  addedFrom?: string
  /** Read from the task on every read, never saved. */
  live?: BoardLive
  factory?: {
    id: string
    parameters?: Readonly<Record<string, string | boolean | number>>
  }
}
export type CardQuestion = { text: string; options: string[]; answer?: string }
/** Why an agent cannot plan on this computer, or not before its sign-in. */
export type AgentGap = "not-installed" | "turned-off" | "signed-out"
/** What it says while a factory's own stage waits for the person's decision. */
export const REVIEW_STAGE = "Review the stage"

export type BoardState = {
  revision: number
  paused: boolean
  cards: BoardCard[]
  activity: { actor: string; text: string; at: number; card?: string }[]
  sources?: BoardContext[]
  agents?: string[]
  agentGaps?: Partial<Record<string, AgentGap>>
  /** An idea the person adds is handed to an agent to sort; off unless somebody turned it on. */
  sortNew?: boolean
  /** Open issues with this label become ideas. */
  issueLabel?: string
  issuesReadAt?: number
}
export type BoardAction = {
  op: string
  id?: string
  title?: string
  label?: string | null
  priority?: string
  agent?: string
  machine?: string | null
  branch?: string | null
  allowOriginBehind?: boolean
  dependsOn?: string | string[] | null
  question?: string
  options?: string[]
  overlaps?: string
  ready?: boolean
  factoryWhy?: string
  answer?: string
  sortNew?: boolean
  context?: BoardContext[]
  index?: number
  ref?: string
  revision?: number
  requestId?: string
  confirm?: string
  factory?: {
    id: string
    parameters?: Readonly<Record<string, string | boolean | number>>
  } | null
}

/** Project ids namespace local card numbers, dependencies and write revisions. */
export type ProjectBoard = { project: string; name: string; board: BoardState }
export type BoardCollection = {
  boards: ProjectBoard[]
  unavailable: string[]
}
