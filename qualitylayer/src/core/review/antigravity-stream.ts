// Antigravity's headless review stream (`--output-format stream-json`), as the spike recorded it in
// tests/fixtures/agents/antigravity.

import { clip, hint, object, onWhat, parse, type StreamReader, text } from "./event-lines.ts"

/** Antigravity names the parameters of a tool in capitals (`Path`, `CommandLine`). */
const lowered = (value: unknown): Record<string, unknown> =>
  Object.fromEntries(Object.entries(object(value)).map(([key, item]) => [key.toLowerCase(), item]))

/** The one permission mode in which a headless run cannot change anything: it denies what needs approval. */
const ASKS_FIRST = "request-review"

/**
 * A tool step becomes `ACTIVE` once; the `result` event's `response` is the answer. A command, an
 * edit or a read outside the workspace that it may not run ends the run at once with an empty
 * response and exit 0 (the refused step still shows as `DONE`, so a finished step is no proof of a
 * change). It has no read-only mode: the review's own `--settings` ask first whatever
 * the person's say, and the guard checks the permission mode the `init` event
 * reports (any mode but the one that asks first lets a headless run change files) and stops a run
 * that starts any tool the catalog does not allow.
 */
export const antigravityStream: StreamReader = {
  progress(raw) {
    const step = object(parse(raw)?.step_update)
    if (step.state !== "ACTIVE" || step.step_type !== "tool") return null
    return clip(`${text(step.tool_name)} ${hint(lowered(object(step.tool_info).parameters))}`)
  },
  answer(lines) {
    for (const raw of lines) {
      const event = parse(raw)
      if (event?.event !== "result") continue
      const result = object(event.result)
      return result.status === "SUCCESS" ? text(result.response).trim() : ""
    }
    return ""
  },
  guard(root, allowed) {
    let begun = false
    return (raw) => {
      const event = parse(raw)
      if (event === null) return null
      const first = !begun
      begun = true
      if (first) return initBreak(event)
      if (event.event === "result") return null
      if (event.event !== "step_update")
        return `sent an unknown ${text(event.event) || "untyped"} event`
      return stepBreak(object(event.step_update), root, allowed)
    }
  },
}

/** Step types that only report what was said: they cannot act. */
const HARMLESS_STEPS = new Set(["user_input", "agent_response", "system_message"])

/** Why the first event is not the init of a run that asks first, or null. */
function initBreak(event: Record<string, unknown>): string | null {
  if (event.event !== "init") return "did not begin with its init event"
  const mode = text(object(event.init).permission_mode)
  return mode === ASKS_FIRST
    ? null
    : `ran in ${mode || "an unknown"} mode, where it can change files`
}

/**
 * Why one step must stop the run: a tool step, in any state, must be of an allowed tool, and a step
 * of any type that is not explicitly harmless is unknown and may act.
 */
function stepBreak(
  step: Record<string, unknown>,
  root: string,
  allowed: readonly string[],
): string | null {
  const type = text(step.step_type)
  if (HARMLESS_STEPS.has(type)) return null
  if (type !== "tool") return `ran an unknown ${type || "untyped"} step`
  const tool = text(step.tool_name)
  if (allowed.includes(tool)) return null
  return `used the ${tool} tool${onWhat(lowered(object(step.tool_info).parameters), root)}`
}
