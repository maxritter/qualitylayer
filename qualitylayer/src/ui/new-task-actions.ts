import type { HistorySession } from "../core/agents/history-sessions.ts"
import type { DefaultsAgent, PlanningDefaults, PlanningLaunch } from "../core/config-values.ts"
import { SHARED_DESIGN_ASK, SHARED_DESIGN_FILE } from "../core/interaction-docs/attachment-rules.ts"
import type { FactoryLaunchSelection } from "../factory-contracts.ts"
import type { AgentHistoryApi } from "./agent-history-api.ts"
import { EXISTING, type NewTaskKind, SHARED } from "./new-task-copy.tsx"
import { ticketIn, type useTicket, workName } from "./new-task-link.tsx"
import { type NewTaskDraft, resumeRequest, startRequest } from "./new-task-state.ts"
import type { ProjectTarget } from "./ProjectPicker.tsx"
import type { PlannerPick } from "./run/ExtraPlanners.tsx"
import type { LaunchBranchResolved } from "./run/LaunchBranch.tsx"
import type { RunWindow, useOptionalRuns } from "./run-context.tsx"
import { runColors } from "./runs-api.ts"

type TicketStart = { problem: string } | { problem?: undefined; prompt: string; from?: string }

/** The request a start sends: with a ticket link, the link and the person's words beside it. */
function ticketStart(opts: {
  prompt: string
  ticket: ReturnType<typeof useTicket>
  kind: NewTaskKind
  /** The task starts from a plan or a shared page: a link beside it is part of the words. */
  asGiven: boolean
}): TicketStart {
  const { ticket, prompt } = opts
  // A review reads its pull request itself: the link starts no ticket task.
  if (opts.kind === "chat" || opts.kind === "review" || opts.asGiven) return { prompt }
  const words = ticketIn(prompt)?.words ?? ""
  if (ticket.state === "unread" && words === "")
    return { problem: `${ticket.problem} Describe the work beside the link to start anyway.` }
  return ticket.state === "read" || ticket.state === "unread"
    ? { prompt: words, from: ticket.link.url }
    : { prompt }
}

type NewTaskStartOptions = {
  agent: DefaultsAgent
  own: Exclude<DefaultsAgent, "other"> | null
  target: ProjectTarget | null
  runs: ReturnType<typeof useOptionalRuns>
  existing: boolean
  pasted: boolean
  /** The plan is one somebody shared; the field holds the words beside it. */
  shared: boolean
  /** The title of the shared page the task builds from, when that is no plan. */
  page: string | null
  prompt: string
  kind: NewTaskKind
  resolved: LaunchBranchResolved
  values: PlanningDefaults
  fromPlan: string | undefined
  chosenPlanners: PlannerPick[]
  factory?: FactoryLaunchSelection
  /** The agent picks the factory. */
  automatic: boolean
  remembered: PlanningLaunch | undefined
  fileRevision: number
  attempt: React.RefObject<{ key: string; id: string }>
  ticket: ReturnType<typeof useTicket>
  launchFiles: File[]
  chatCard: boolean
  startedChat: React.RefObject<boolean>
  setStarting: (v: boolean) => void
  setProblem: (v: string | null) => void
  clearFiles: () => void
  onPrompt: (text: string) => void
  onDraft?: (draft: NewTaskDraft | null) => void
  onStarted?: (run: RunWindow) => void
  onClose: () => void
}

/** What the planner is asked with an existing plan; beside a shared one the person can add words. */
const planRequest = ({ shared, prompt }: NewTaskStartOptions): string =>
  shared ? `${SHARED.request} ${prompt.trim()}`.trim() : EXISTING.request

/** The request, and the name it cannot give the task: that of a page without words, a link or a review. */
function askedFor(opts: NewTaskStartOptions, asked: Extract<TicketStart, { prompt: string }>) {
  const { page, prompt, existing } = opts
  if (page !== null) {
    const words = `${SHARED_DESIGN_ASK} ${prompt.trim()}`.trim()
    const title = prompt.trim() === "" ? { title: page } : {}
    return { prompt: words, design: SHARED_DESIGN_FILE, ...title }
  }
  if (existing) return { prompt: planRequest(opts) }
  // Work from a link has no words of its own to be named after, nor has a factory's review.
  const named = asked.from !== undefined || (opts.kind === "review" && opts.factory !== undefined)
  if (!named) return { prompt: asked.prompt }
  const words = prompt.trim().replace(/^#?(?=\d+$)/, "Pull request #")
  return { prompt: asked.prompt, title: workName(words, opts.ticket) }
}

/** The run a start asks for, with the permissions this agent was last started with. */
function newTaskRequest(
  opts: NewTaskStartOptions,
  cwd: string,
  asked: Extract<TicketStart, { prompt: string }>,
) {
  const request = startRequest({
    agent: opts.agent,
    ...askedFor(opts, asked),
    ...(asked.from !== undefined ? { from: asked.from } : {}),
    kind: opts.kind,
    cwd,
    resolved: opts.resolved,
    values: opts.values,
    ...(opts.fromPlan !== undefined ? { fromPlan: opts.fromPlan } : {}),
    planners: opts.chosenPlanners,
    ...(opts.factory !== undefined ? { factory: opts.factory } : {}),
    ...(opts.automatic ? { automatic: true } : {}),
  })
  if (opts.remembered?.agent === opts.own)
    Object.assign(request.settings, {
      perm: opts.remembered.perm,
      ...(opts.remembered.permMode ? { permMode: opts.remembered.permMode } : {}),
    })
  return request
}

export async function runNewTaskStart(opts: NewTaskStartOptions): Promise<void> {
  if (opts.own === null || opts.target === null || opts.runs === null) {
    opts.setProblem(
      "This window cannot start an agent yet. Choose a project and an agent, or copy the prompt and run it in your own agent.",
    )
    return
  }
  const asked = ticketStart({ ...opts, asGiven: opts.existing || opts.page !== null })
  if (asked.problem !== undefined) {
    opts.setProblem(asked.problem)
    return
  }
  const request = newTaskRequest(opts, opts.target.path, asked)
  const key = JSON.stringify([
    request,
    opts.fileRevision,
    opts.existing && opts.pasted ? opts.prompt : "",
  ])
  if (opts.attempt.current.key !== key) opts.attempt.current = { key, id: crypto.randomUUID() }
  opts.setStarting(true)
  opts.setProblem(null)
  try {
    const run = await opts.runs.start(
      {
        ...request,
        idempotencyKey: opts.attempt.current.id,
        colors: runColors(),
      },
      opts.launchFiles,
    )
    opts.startedChat.current = opts.kind === "chat"
    opts.clearFiles()
    opts.onPrompt("")
    if (!opts.chatCard) opts.onDraft?.(null)
    opts.onStarted?.(run)
    opts.onClose()
  } catch (cause) {
    opts.setProblem(cause instanceof Error ? cause.message : "The agent could not start.")
  } finally {
    opts.setStarting(false)
  }
}

export async function runNewTaskResume(opts: {
  session: HistorySession
  runs: ReturnType<typeof useOptionalRuns>
  target: ProjectTarget | null
  historyApi: AgentHistoryApi
  startedChat: React.RefObject<boolean>
  setResuming: (id: string | null) => void
  setProblem: (v: string | null) => void
  onStarted?: (run: RunWindow) => void
  onClose: () => void
}): Promise<void> {
  if (opts.runs === null || opts.target === null) return
  opts.setResuming(opts.session.id)
  opts.setProblem(null)
  try {
    const made = await opts.historyApi.resume(opts.target.path, opts.session.agent, opts.session.id)
    const run = await opts.runs.start({
      ...resumeRequest(made.task, opts.session, made.cwd),
      colors: runColors(),
    })
    opts.startedChat.current = true
    opts.onStarted?.(run.task ? run : { ...run, task: made.task })
    opts.onClose()
  } catch (cause) {
    opts.setProblem(cause instanceof Error ? cause.message : "That session could not be resumed.")
  } finally {
    opts.setResuming(null)
  }
}

export async function runNewTaskCopy(opts: {
  previewKey: string
  savedPaths: () => Promise<string[]>
  promptFor: (attached: readonly string[]) => string
  onCopy:
    | ((text: string, note: string) => void)
    | ((text: string, note: string) => Promise<boolean>)
  onRememberPlanning?: (choice: PlanningLaunch) => Promise<void>
  setCopying: (v: boolean) => void
  setProblem: (v: string | null) => void
  setCopied: (v: { key: string; text: string } | null) => void
}): Promise<void> {
  opts.setCopying(true)
  opts.setProblem(null)
  try {
    const text = opts.promptFor(await opts.savedPaths())
    const accepted = await opts.onCopy(text, "Copied the prompt")
    if (accepted !== false) {
      await opts.onRememberPlanning?.({
        at: Date.now(),
        agent: "other",
        model: "",
        effort: "",
        perm: "own",
        permMode: "",
        runWhere: "terminal",
        works: "checkout",
      })
      opts.setCopied({ key: opts.previewKey, text })
    }
  } catch (cause) {
    opts.setProblem(cause instanceof Error ? cause.message : "The files could not be saved.")
  } finally {
    opts.setCopying(false)
  }
}
