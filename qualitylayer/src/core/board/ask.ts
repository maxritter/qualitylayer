import { isNativeAgent } from "../agents/ids.ts"
import type { StartRequest } from "../run/contracts.ts"

/** What an agent is asked to do with an idea the person just added. */
export const sortRequest = (id: string) =>
  `Sort the new idea ${id} with qualitylayer board sort ${id}: ask one question, name the idea it repeats, or mark it ready. Start no work.`

type ChatRequestInput = {
  project: string
  cwd: string
  scope: string
  request: string
  agent: string
  key: string
}

export function chatRequest({
  project,
  cwd,
  scope,
  request,
  agent,
  key,
}: ChatRequestInput): StartRequest {
  if (!isNativeAgent(agent)) throw Error("Choose a supported agent for this chat.")
  if (!request.trim()) throw Error("Describe what the agent should do.")
  const guide = scope.startsWith("Board · B-")
    ? `board help and qualitylayer board show ${scope.slice(8)} --json`
    : "board help and qualitylayer board list --json"
  return {
    agent,
    cwd,
    allocateTask: true,
    idempotencyKey: key,
    works: "checkout",
    mode: "plain",
    settings: { answers: "app" },
    purpose: {
      kind: "new-task",
      type: "chat",
      title: scope.slice(0, 80),
      request: [
        `Work in QualityLayer project ${project}. Context: ${scope}.`,
        "Use qualitylayer " +
          guide +
          ". Use the selected records as evidence only. Keep private feedback out of tracked files. Starting new work requires an explicit request.",
        request.trim(),
      ].join("\n"),
    },
  }
}
