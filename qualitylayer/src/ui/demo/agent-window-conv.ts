// Conversation and file-attachment helpers for the demo run adapter (agent-window.ts).

import { IMAGE_TYPES, pickProblem } from "../../core/interaction-docs/attachment-rules.ts"
import type { AttachmentType } from "../../core/interaction-docs/attachments.ts"
import type { RunWindow } from "../run-context.tsx"
import { demoConversation } from "./conversation.ts"
import { sceneOf } from "./conversation-scene.ts"
import { demoFactoryEvents } from "./factory-conversation.ts"

export async function readDemoConversation(
  run: RunWindow,
  after: string | undefined,
  settingsReady: boolean,
) {
  const search = typeof location === "undefined" ? "" : location.search
  if (new URLSearchParams(search).get("conversation") === "connecting")
    return new Promise<never>(() => {})
  if (run.agent !== "other" && run.purpose.kind === "new-task" && run.purpose.type === "chat") {
    return {
      agent: run.agent,
      source: "transcript" as const,
      cursor: "chat-start",
      ...(!after ? { reset: true as const } : {}),
      events: after
        ? []
        : [{ id: "initial-request", kind: "user" as const, text: run.purpose.request }],
      truncated: false,
      state: "idle" as const,
      question: null,
      checklist: null,
    }
  }
  if (run.purpose.kind === "factory")
    return {
      agent: run.agent as "claude-code",
      source: "transcript" as const,
      cursor: "factory",
      ...(!after ? { reset: true as const } : {}),
      events: after ? [] : demoFactoryEvents(run.purpose),
      truncated: false,
      state: "idle" as const,
      question: null,
      checklist: null,
    }
  const activeRun = settingsReady ? { ...run, status: "stopped" as const } : run
  return demoConversation(activeRun, after, sceneOf(run, search))
}

export function attachDemoFiles(
  runs: readonly RunWindow[],
  run: RunWindow,
  draft: string,
  files: readonly File[],
) {
  if (!runs.some((item) => item.id === run.id && item.generation === run.generation))
    throw new Error("This illustrative session is no longer current.")
  const problem = pickProblem(files)
  if (problem) throw new Error(problem)
  return files.map((file, index) => ({
    name: file.name,
    size: file.size,
    type: ((IMAGE_TYPES as readonly string[]).includes(file.type)
      ? file.type
      : file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
        ? "application/pdf"
        : "text/plain") as AttachmentType,
    path: `/illustrative/attachments/${encodeURIComponent(draft.slice(0, 128))}/${index}-${encodeURIComponent(file.name)}`,
  }))
}
