// The demonstration's agent on a factory's draft: what it read, changed and checked, and what it says.
import type { ConversationEvent } from "../../core/conversation/types.ts"
import { factoryDraftPrompt } from "../../core/factory/draft-prompt.ts"
import type { FactoryPurpose } from "../../core/run/contracts.ts"

const at = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

function call(
  id: string,
  name: string,
  tool: "read" | "edit" | "shell",
  target: string,
  result: { summary?: string; diff?: { path: string; added: number; removed: number } },
): ConversationEvent[] {
  return [
    { id, kind: "tool", callId: id, name, tool, target },
    { id: `${id}-result`, kind: "tool-result", callId: id, ok: true, ...result },
  ] as ConversationEvent[]
}

export function demoFactoryEvents(purpose: FactoryPurpose): ConversationEvent[] {
  const folder = `~/.qualitylayer/projects/platform/factory-drafts/${purpose.factory}`
  const file = (relPath: string) => `${folder}/${relPath}`
  const opening: ConversationEvent = {
    id: "factory-request",
    kind: "user",
    text: factoryDraftPrompt(purpose, folder),
    at: at(96),
  }
  if (purpose.factory !== "acme-delivery")
    return [
      opening,
      {
        id: "factory-note",
        kind: "assistant",
        text: "This is the demonstration, so no agent runs here. Open **acme-delivery** to see a change by asking.",
      },
    ]
  return [
    opening,
    ...call("f1", "Read", "read", file("factory.yaml"), { summary: "146 lines" }),
    ...call("f2", "Read", "read", "package.json", { summary: "58 lines" }),
    ...call("f3", "Edit", "edit", file("factory.yaml"), {
      diff: { path: "factory.yaml", added: 26, removed: 10 },
    }),
    ...call("f4", "Write", "edit", file("stages/contract.md"), {
      diff: { path: "stages/contract.md", added: 3, removed: 0 },
    }),
    ...call("f5", "Bash", "shell", "qualitylayer factory validate", { summary: "valid" }),
    {
      id: "factory-answer",
      kind: "assistant",
      text: "**Contract Tests** now runs after the checks, with the `npm run test:contract` your repository already has. A broken contract goes back to Implement.\n\n**Simplify** is gone, and the reviews stop after two rounds.",
    },
    { id: "factory-end", kind: "turn-end", durationMs: 71_000, tokens: 24_000, at: at(4) },
  ]
}
