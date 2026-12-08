// The messages a person sends while the agent works wait in the App until its turn ends. Each one can
// be sent at once by interrupting the agent, or taken back into the composer.

import { AGENT_CAPABILITIES } from "../../../core/run/launch-spec.ts"
import type { RunWindow } from "../../run-context.tsx"
import type { MessageDraft } from "./context-draft.ts"
import type { RetainedQueue } from "./draft-handoff.ts"
import { prependDrafts, type RetainedDrafts } from "./draft-handoff.ts"

/** A message held back while the agent works: the draft exactly as it was typed. */
export type Held = MessageDraft & { key: number }

/** Plain Enter steers these native clients without the App sending an interrupt. */
export const nativeSteering = (agent: RunWindow["agent"]): boolean =>
  ["claude-code", "codex", "copilot", "pi", "oh-my-pi", "opencode", "cursor"].includes(agent)

export function sameQueue(
  queue: RetainedQueue,
  run: Pick<RunWindow, "generation" | "nativeSession">,
): boolean {
  return (
    queue.generation === run.generation &&
    (!queue.nativeSession || queue.nativeSession === run.nativeSession)
  )
}

/**
 * Whether "Interrupt and send" is offered for a message, and the reason when it is not. An agent with no
 * interrupt key cannot be stopped from here; a window that is only watching or still starting cannot
 * either. In both the message still goes out when the turn ends.
 */
export function queueInterrupt(
  agent: RunWindow["agent"],
  name: string,
  windowCan: boolean,
): { ok: true } | { ok: false; why: string } {
  if (!AGENT_CAPABILITIES[agent].interruptKey)
    return {
      ok: false,
      why: `${name} has no interrupt, so this message is sent when its turn ends.`,
    }
  if (!windowCan)
    return {
      ok: false,
      why: `${name} cannot be interrupted from this window right now, so this message is sent when its turn ends.`,
    }
  return { ok: true }
}

/** What the person sees for a held message: its words, or the files when it has none. */
export function heldLabel(item: Pick<Held, "text" | "files" | "context">): string {
  const words = item.text.trim()
  if (words) return words
  if (item.context) return item.context.quote || "Context attachment"
  return item.files.length === 1 ? "1 attached file" : `${item.files.length} attached files`
}

/** A held message put back in front of the draft, so its words come first and nothing typed since is lost. */
export function restoreHeld(draft: MessageDraft, items: readonly Held[]): RetainedDrafts {
  if (draft.context || items.some((item) => item.context))
    return items.reduceRight<RetainedDrafts>(
      (before, item) => prependDrafts(before, { current: item, previous: [] }),
      { current: draft, previous: [] },
    )
  const words = [...items.map((item) => item.text.trim()), draft.text.trim()].filter(Boolean)
  return {
    current: {
      ...draft,
      text: words.join("\n"),
      files: [...items.flatMap((item) => item.files), ...draft.files],
    },
    previous: [],
  }
}
