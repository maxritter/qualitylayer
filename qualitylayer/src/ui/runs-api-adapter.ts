import type { CommandCatalog } from "../core/conversation/commands/types.ts"
import type {
  ConversationEvent,
  ConversationPage,
  ConversationSnapshot,
} from "../core/conversation/types.ts"
import type { Usage } from "../core/cost/usage.ts"
import type { AgentLimits } from "../core/limits/index.ts"
import type { ControlRequest, RunSummary, StartRequest } from "../core/run/contracts.ts"
import type { TurnChanges } from "../core/run/turn-snapshots.ts"
import { createTerminalView } from "./agent-window/view.ts"
import { subscribeEventCount } from "./hooks.ts"
import { permissionAnswered } from "./permission-toasts.ts"
import type { RunAdapter } from "./run-context.tsx"
import { parseSourceSupported, type RunSupport } from "./runs-api.ts"
import {
  answerRunApproval,
  answerRunPicker,
  attachRunFiles,
  callRunApi,
  type FetchRun,
  handoffRunWorkflow,
  readRecord,
} from "./runs-api-calls.ts"

export type { FetchRun }

/** How many of the newest turns the Conversation asks the changes of. */
const CHANGES_TURNS = 30

export function createRunAdapter(fetcher: FetchRun = (...args) => fetch(...args)): RunAdapter {
  let support: RunSupport | undefined
  const call = <T>(path: string, request?: unknown, files?: readonly File[]) =>
    callRunApi<T>(fetcher, path, request, files)
  return {
    list: () =>
      call<{ runs: RunSummary[]; supported?: boolean; platform?: string }>("/api/agent-runs").then(
        (reply) => {
          support = parseSourceSupported(reply)
          return reply.runs
        },
      ),
    handoffWorkflow: (run, type, proof, retry = false, fromSavedPlan = false) =>
      handoffRunWorkflow(fetcher, { run, type, proof, retry, fromSavedPlan }),
    start: (request: StartRequest, files?: readonly File[]) =>
      call<RunSummary>("/api/agent-runs", request, files),
    control: (id: string, request: ControlRequest) =>
      call<RunSummary>(`/api/agent-runs/${encodeURIComponent(id)}/control`, request),
    attach: (run, options) =>
      createTerminalView({
        ...options,
        url: `/api/agent-runs/${encodeURIComponent(run.id)}/attach`,
      }),
    conversation: (run, after, pickerProof) =>
      readRecord<ConversationSnapshot>(
        fetcher,
        `/api/agent-runs/${encodeURIComponent(run.id)}/conversation${after ? `?after=${encodeURIComponent(after)}` : ""}`,
        "The conversation could not be read.",
        pickerProof ? { headers: { "x-qualitylayer-picker-proof": pickerProof } } : undefined,
      ),
    conversationEarlier: (run, before) =>
      readRecord<ConversationPage>(
        fetcher,
        `/api/agent-runs/${encodeURIComponent(run.id)}/conversation?${new URLSearchParams({ before })}`,
        "Earlier messages could not be read.",
      ),
    conversationEvent: async (run, id) =>
      (
        await readRecord<{ event: ConversationEvent }>(
          fetcher,
          `/api/agent-runs/${encodeURIComponent(run.id)}/conversation?${new URLSearchParams({ event: id })}`,
          "The full message could not be read.",
        )
      )?.event,
    turnChanges: async (run) =>
      (
        await readRecord<{ turns: TurnChanges[] }>(
          fetcher,
          `/api/agent-runs/${encodeURIComponent(run.id)}/changes?limit=${CHANGES_TURNS}`,
          "The changes of each turn could not be read.",
        )
      )?.turns,
    limits: async (refresh = false) =>
      (
        await readRecord<{ limits: AgentLimits[] }>(
          fetcher,
          refresh ? "/api/limits?refresh=1" : "/api/limits",
          "The plan limits could not be read.",
        )
      )?.limits,
    usage: async (period) => {
      const usage = await readRecord<Usage>(
        fetcher,
        `/api/usage?period=${period}`,
        "The usage could not be read.",
      )
      return Array.isArray(usage?.agents) ? usage : undefined
    },
    commandCatalog: async (run, refresh) => {
      const query = new URLSearchParams({
        generation: String(run.generation),
        ...(refresh ? { refresh: "1" } : {}),
      })
      const response = await fetcher(
        `/api/agent-runs/${encodeURIComponent(run.id)}/conversation/catalog?${query}`,
      )
      if (!response.ok) throw new Error("Could not read this agent’s skills.")
      return (await response.json()) as CommandCatalog
    },
    conversationClosed: async (run) => {
      try {
        await fetcher(`/api/agent-runs/${encodeURIComponent(run.id)}/conversation/closed`, {
          method: "POST",
          keepalive: true,
        })
      } catch {
        // The server also notices when the window's connection ends.
      }
    },
    conversationWorker: (run, worker, after) =>
      readRecord<ConversationSnapshot>(
        fetcher,
        `/api/agent-runs/${encodeURIComponent(run.id)}/conversation?${new URLSearchParams({ worker, ...(after ? { after } : {}) })}`,
        "The subagent conversation could not be read.",
      ),
    attachFiles: (run, draft, files) => attachRunFiles(fetcher, run, draft, files),
    answerApproval: async (run, approval, answer) => {
      await answerRunApproval(fetcher, run, approval, answer)
      permissionAnswered(run, answer)
    },
    answerPicker: (run, answer, proof, upload) =>
      answerRunPicker(fetcher, run, answer, proof, upload),
    support: () => support,
    subscribe: (changed) => subscribeEventCount("runs", changed),
  }
}

export const runsApi = createRunAdapter()
