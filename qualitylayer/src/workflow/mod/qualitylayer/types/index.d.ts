/** What `qualitylayer status --json` reports for the open task; the mod draws it and decides nothing. */
export type Snapshot = {
  /** `kind` is the task's kind in words: Feature or Bug fix. */
  task: {
    id: string
    slug: string
    title: string
    kind: string
    stage: string
    /** Where the person approves: in this chat (`terminal`) or in the App. */
    approvals?: 'app' | 'terminal'
    /** How many items wait for the person, when the report carries it (the task summary's count). */
    openItems?: number
    /** What the person has to do, when the report carries the task summary's word for it. */
    action?: string | null
  }
  /** The same count at the report's top level, where `status --json` may put it. */
  open_items?: number | null
  /** Whether the task stands in Home's Needs you, with the App's words; null when it does not. */
  needs_you?: { words: string } | null
  /** The open question, and the one place that asks it; an older report does not say where. */
  question?: string | null
  asked_in?: 'app' | 'agent' | null
  /** The task's steps grouped Plan, Build and Check, with where the task stands: Plan, Implement and Verify. */
  track: { id: string; label: string; group: 'Plan' | 'Build' | 'Check'; state: 'done' | 'now' | 'todo' }[]
  /** Whose turn the CLI records; older reports may omit it. */
  waiting_on?: { kind: 'person' | 'agent' | 'helper' | 'none' | 'unknown'; reason: string; since: number | null }
  /** The gate waiting for the user, null once decided. */
  gate: {
    target: string
    minutes: number
    cockpit: string | null
  } | null
  build: {
    slices: { n: number; title: string; done: number; total: number }[]
  } | null
  quality: { step: string; state: string; open?: number }[]
  helpers: { id: string; role: string | null; model: string | null; line: string; minutes: number }[]
  review: {
    name: string
    model: string
    state: string
    findings: number | null
    line: string | null
  } | null
  /** Where the build stands during Implement, with its words: the step and the task. */
  progress?: {
    words: { place: string }
  } | null
  /** What the build needs from the person, still open; `waiting` once nothing else is left to build. */
  needs?: { for: string; what: string; waiting: boolean }[]
  /** QualityLayer's own refusal: how often it came in a row, and how many errors the latest one named. */
  refusal?: { lead: string; words: string; count: number; errors?: number } | null
}

/** One other task on the board, as `qualitylayer status --json --board` reports it (core/status/board.ts). */
export type BoardRow = {
  id: string
  title: string
  project: string
  /** The App's row words. */
  words: string
  since: number | null
  link: string | null
  /** The command that resumes the agent when the move is the person's outside the App. */
  command: string | null
  agent: string | null
  pr: { number: number | null; url: string; readAt: number } | null
  progress: { done: number; total: number } | null
}
export type BoardPart = { rows: BoardRow[]; count: number }
/** Every other task: what needs the person, what agents run, the open pull requests that wait on no one. */
export type Board = { needs: BoardPart; running: BoardPart; prs: BoardPart; home: string | null }
/** What Claude Code reports of this session: its model, and how full the context window is once known. */
export type SessionUse = { model: string; percent: number | null }
export type BoardPartKey = 'needs' | 'running' | 'prs'

declare module 'claude-code' {
  interface PluginState {
    qualitylayer: {
      snapshot: Snapshot | null
      /** The other tasks, read on the board's own slower clock; null until the first read. */
      board: Board | null
      /** This session's model and context use; null until Claude Code reports them. */
      use: SessionUse | null
      /** The pane's parts the person folded. */
      folds: BoardPartKey[]
      /** The pane is open: the band keeps only its first line. */
      paneShown: boolean
      error: string | null
      /** Claude Code's theme setting, which picks the App's colours for light or dark. */
      theme: string | null
      /** A recorded task-count increase, cleared after 900 ms. */
      progressCue: { task: string; version: number } | null
    }
  }
}
