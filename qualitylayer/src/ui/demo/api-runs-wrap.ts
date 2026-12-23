// Workflow handoff and Chat run-adapter wrappers for the demo API (api.ts).

import type { Api } from "../api.ts"
import type { RunStart, RunWindow } from "../run-context.tsx"
import type { DemoRunAdapter } from "./agent-window.ts"
import {
  type TooLong,
  tooLongCatalog,
  tooLongEvents,
  tooLongRun,
  tooLongView,
} from "./api-runs-too-long.ts"
import { chatConversation, chatTurnChanges } from "./chat-changes.ts"

const CHAT_TASKS = {
  scope: "native-session",
  revision: "1",
  coverage: "snapshot" as const,
  items: [
    { id: "1", text: "Reproduce archived account omission", status: "completed" as const },
    {
      id: "2",
      text: "Include accounts archived during the reporting period",
      status: "in_progress" as const,
    },
    {
      id: "3",
      text: "Verify exports across long reporting periods and account names",
      status: "pending" as const,
    },
  ],
}

function canHandoffRun(
  current: RunWindow | undefined,
  run: RunWindow,
  proof: string,
): current is RunWindow {
  if (!current) return false
  const sameRun =
    current.generation === run.generation && current.nativeSession === run.nativeSession
  const hasControl = current.viewer?.controller === true && current.viewer.canType === true
  return sameRun && hasControl && current.viewer?.pickerProof === proof
}

function questionAvailabilityFor(chatFixture: string | null, params: URLSearchParams) {
  if (chatFixture === "expired") return "expired" as const
  const state = params.get("question-state")
  if (state === "catching-up" || state === "read-only" || state === "unsupported") return state
  return "ready" as const
}

function buildChatQuestion(
  run: RunWindow,
  availability: "ready" | "expired" | "catching-up" | "read-only" | "unsupported",
  params: URLSearchParams,
) {
  return {
    id: "native-question",
    agent: run.agent === "codex" ? ("codex" as const) : ("claude-code" as const),
    answerable: availability === "ready",
    availability,
    questions: [
      {
        id: "archived-scope",
        header: "Archived accounts",
        question:
          "Which accounts should the export include when the reporting period spans an archive date?",
        multiSelect: false,
        options: [
          {
            label:
              params.get("chat-long") === "1"
                ? "Include all usage recorded before each account was archived during the selected reporting period (Recommended)"
                : "Archived during the period",
            description: "Include usage recorded before the account was archived.",
          },
          {
            label: "Every archived account",
            description: "Include accounts archived before or during this period.",
          },
        ],
      },
      {
        id: "columns",
        header: "Columns",
        question: "Which columns should the export add?",
        multiSelect: true,
        options: [{ label: "Archived on" }, { label: "Account status" }],
      },
    ],
  }
}

function decorateChatRun(run: RunWindow, failed: boolean, tooLong?: TooLong): RunWindow {
  if (!run.viewer) return run
  return {
    ...run,
    ...(failed
      ? { status: "failed" as const, error: "The agent could not start. Your work is kept." }
      : {}),
    ...(tooLong ? tooLongRun(run, tooLong) : {}),
    viewer: { ...run.viewer, pickerProof: "a".repeat(64) },
  }
}

function buildWorkflowRuns(runs: DemoRunAdapter, promoteChat: Api["promoteChat"]): DemoRunAdapter {
  return {
    ...runs,
    handoffWorkflow: async (run, type, proof) => {
      const current = (await runs.list()).find((item) => item.id === run.id)
      if (!canHandoffRun(current, run, proof))
        throw new Error("Take control of this illustrative agent window before starting the Plan.")
      const task =
        current.task ?? (current.purpose.kind === "task" ? current.purpose.task : undefined)
      if (!task) throw new Error("This illustrative window has no task.")
      await promoteChat(task, type)
      return { handoff: "sent" }
    },
  }
}

/** Tells the demo's tasks what the person started and sent, so the story goes on. */
function listening(
  runs: DemoRunAdapter,
  onMessage: (task: string, text: string) => void,
  onStart: (request: RunStart) => void,
): DemoRunAdapter {
  return {
    ...runs,
    start: async (request, files) => {
      const run = await runs.start(request, files)
      onStart(request)
      return run
    },
    attach: (run, options) => {
      const view = runs.attach(run, options)
      const task = run.task ?? (run.purpose.kind === "task" ? run.purpose.task : undefined)
      if (task !== undefined) view.onInput((text) => onMessage(task, text))
      return view
    },
  }
}

function resolveChatPickerAnswer(
  params: URLSearchParams,
  answer: Record<string, unknown>,
  clearQuestion: () => void,
) {
  if (params.get("answer") === "error")
    throw new Error("The agent did not accept this answer. Your choices are kept.")
  if (params.get("answer") === "expired") return { status: "expired" as const }
  if (!("questionId" in answer) || answer.questionId === "columns") clearQuestion()
  return { status: "confirmed" as const }
}

type Snapshot = NonNullable<Awaited<ReturnType<NonNullable<DemoRunAdapter["conversation"]>>>>

function chatSnapshot(
  snapshot: Snapshot,
  question: ReturnType<typeof buildChatQuestion> | null,
  tooLong: TooLong | undefined,
) {
  return {
    ...snapshot,
    checklist: CHAT_TASKS,
    question,
    events: tooLong
      ? tooLongEvents(chatConversation(snapshot.events), tooLong)
      : chatConversation(snapshot.events),
    ...(tooLong ? { state: "idle" as const } : {}),
    workers: [],
  }
}

function buildChatRuns(
  runs: DemoRunAdapter,
  workflowRuns: DemoRunAdapter,
  opts: { chatFixture: string; params: URLSearchParams; onChange: () => void },
): DemoRunAdapter {
  const { chatFixture, params, onChange } = opts
  let chatQuestion = chatFixture === "question" || chatFixture === "expired"
  const availability = questionAvailabilityFor(chatFixture, params)
  const tooLong = chatFixture === "too-long" ? { fresh: false, compacted: false } : undefined
  return {
    ...workflowRuns,
    ...(tooLong ? tooLongCatalog : {}),
    turnChanges: async (run) => {
      const original = await runs.turnChanges?.(run)
      const turn = original?.[0]
      return turn ? chatTurnChanges(turn.at, turn.since) : original
    },
    list: async () =>
      (await runs.list()).map((run) => decorateChatRun(run, chatFixture === "failed", tooLong)),
    attach: (run, options) => {
      const view = runs.attach(run, {
        ...options,
        onViewer: (state) =>
          options.onViewer?.({
            ...state,
            ...(state.controller && state.canType ? { pickerProof: "a".repeat(64) } : {}),
          }),
      })
      return tooLong ? tooLongView(view, run, tooLong, onChange) : view
    },
    conversation: async (run, after) => {
      const snapshot = await runs.conversation?.(run, after)
      if (!snapshot) return snapshot
      const question = chatQuestion ? buildChatQuestion(run, availability, params) : null
      return chatSnapshot(snapshot, question, tooLong)
    },
    answerPicker: async (_run, answer) =>
      resolveChatPickerAnswer(params, answer as Record<string, unknown>, () => {
        chatQuestion = false
        onChange()
      }),
  }
}

export function wrapDemoRuns(
  runs: DemoRunAdapter,
  opts: {
    chatFixture: string | null
    params: URLSearchParams
    promoteChat: Api["promoteChat"]
    onChange: () => void
    /** An agent was started, on a task or for something else. */
    onStart: (request: RunStart) => void
    /** What the person sent into a task's session. */
    onMessage: (task: string, text: string) => void
  },
): DemoRunAdapter {
  const workflowRuns = buildWorkflowRuns(
    listening(runs, opts.onMessage, opts.onStart),
    opts.promoteChat,
  )
  if (!opts.chatFixture) return workflowRuns
  return buildChatRuns(runs, workflowRuns, {
    chatFixture: opts.chatFixture,
    params: opts.params,
    onChange: opts.onChange,
  })
}
