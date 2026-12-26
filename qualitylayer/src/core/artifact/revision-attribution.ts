// Who recorded a snapshot of an artifact: the task and the agent session it was taken in.
import type { Ctx } from "../../ctx.ts"
import { sessionIdentity } from "../agents/detect.ts"
import { isNativeAgent, type NativeAgent } from "../agents/ids.ts"
import type { ArtifactHome } from "./store.ts"

export type ArtifactAttribution = {
  task?: { id: string; title: string }
  session?: { id: string; agent: NativeAgent | "other" }
}

const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}~[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/

function validTaskAttribution(
  task: ArtifactAttribution["task"],
): ArtifactAttribution["task"] | undefined {
  if (!task || typeof task.id !== "string" || !TASK_ID.test(task.id)) return undefined
  return typeof task.title === "string" && task.title.length <= 300 ? task : undefined
}

function validSessionAttribution(
  session: ArtifactAttribution["session"],
): ArtifactAttribution["session"] | undefined {
  if (!session || typeof session.id !== "string" || !SESSION_ID.test(session.id)) return undefined
  return isNativeAgent(session.agent) || session.agent === "other" ? session : undefined
}

export function validAttribution(value: unknown): ArtifactAttribution | undefined {
  if (!value || typeof value !== "object") return undefined
  const candidate = value as ArtifactAttribution
  const task = validTaskAttribution(candidate.task)
  const session = validSessionAttribution(candidate.session)
  return task || session
    ? { ...(task ? { task } : {}), ...(session ? { session } : {}) }
    : undefined
}

/** The agent session this command runs in, as the agent itself names it. */
function nativeSession(ctx: Ctx): ArtifactAttribution["session"] {
  const native = sessionIdentity(ctx.env, () => null)
  return native && SESSION_ID.test(native.id) ? native : undefined
}

/** The session a variable names, for an agent that is not recognized otherwise. */
function namedSession(ctx: Ctx): ArtifactAttribution["session"] {
  const named = [
    ["CODEX_SESSION_ID", "codex"],
    ["QUALITYLAYER_SESSION", "other"],
  ] as const
  for (const [name, agent] of named) {
    const id = ctx.env.get(name)?.trim()
    if (id && SESSION_ID.test(id)) return { id, agent }
  }
  return undefined
}

export function attribution(ctx: Ctx, home: ArtifactHome): ArtifactAttribution | undefined {
  const { task, session: given, captureSession } = home.provenance ?? {}
  const session = captureSession ? (nativeSession(ctx) ?? given ?? namedSession(ctx)) : given
  return validAttribution({ task, session })
}
