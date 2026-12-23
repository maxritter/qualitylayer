// Split acceptance shares use the helpers' model. The whole-diff review uses the judge's model.
import type { Ctx } from "../ctx.ts"
import { detectAgent } from "./agents/detect.ts"
import { isNativeAgent } from "./agents/ids.ts"
import type { Helper } from "./briefs.ts"
import { readConfig, SESSION_MODEL } from "./config.ts"
import { agentEntry } from "./handoff/prompt.ts"
import { helperEffort } from "./handoff/start-values.ts"
import { type HelperRole, helperRoleName } from "./scaling.ts"

/**
 * The model a helper of this role runs on (`session` when the working session does the helper work); null
 * for an agent without a model table. Plan, security, and whole-change reviews use the judge.
 * Artifact checks use the design model. Research, building, and acceptance use the helpers' model.
 */
export async function subagentModel(
  ctx: Ctx,
  agent: string,
  role: HelperRole,
  share?: Helper["share"],
): Promise<string | null> {
  if (!isNativeAgent(agent)) return null
  const helperModels = agentEntry(agent).helperModels ?? {}
  if (Object.keys(helperModels).length === 0) return null
  const models = (await readConfig(ctx)).models[agent]
  if (models.helpers === SESSION_MODEL) return SESSION_MODEL
  const picked =
    role === "plan-review" ||
    role === "security" ||
    role === "stage-review" ||
    (role === "judge" && share?.kind !== "slices")
      ? models.judge
      : role === "artifact-check"
        ? models.design
        : models.helpers
  if (agent === "claude-code" && picked !== SESSION_MODEL && !Object.hasOwn(helperModels, picked))
    return null
  return picked
}

/** How this agent starts a helper from its brief file, with the model and effort the reply names. */
function startLine(agent: string, hasModel: boolean): string {
  if (agent === "pi" || agent === "oh-my-pi" || agent === "opencode")
    return "Run each helper with ql_helper, passing only the path of its `brief_file` with its model, effort and minutes."
  if (agent === "copilot")
    return 'Start each helper in an independent subagent via your `task` tool (or a separate headless `copilot -p` process — never in this session), passing only the path of its `brief_file` (with its `model` when set) and the words "Read it in full and follow it".'
  if (agent === "unknown") return ""
  if (agent === "codex")
    return `Start each helper in a subagent with your \`spawn_agent\` tool (never in this session), giving it only the path of its \`brief_file\` and the words "Read it in full and follow it"${hasModel ? ", with its `model` and its `effort` as `reasoning_effort` when `spawn_agent` offers them" : ""}, and wait for its answer.`
  const claudeArgs =
    agent !== "claude-code"
      ? ""
      : hasModel
        ? ", passing its `model` and `effort` to the Agent tool"
        : ", passing its `effort` to the Agent tool (omit `model` to inherit your session's model)"
  return `Start each helper with only the path of its \`brief_file\` and the words "Read it in full and follow it"${claudeArgs}.`
}

/**
 * Each helper on its role's model and effort. With QualityLayer helpers set to This session,
 * none is handed out: its brief comes back in `off` for the session to follow. `start` is the one
 * sentence on how the agent starts the helpers handed out, for the reply to put beside them, and
 * `own` is `off` without it.
 */
export async function staff(
  ctx: Ctx,
  helpers: Helper[],
): Promise<{ on: Helper[]; off: string; start: string; own: string }> {
  const agent = detectAgent(ctx.env)
  const on: Helper[] = []
  const off: Helper[] = []
  for (const helper of helpers) {
    const model = await subagentModel(ctx, agent, helper.role, helper.share)
    // A recheck after a pass reviews a small diff: its brief names a lower effort of its own.
    const effort = helper.effort ?? helperEffort(helper.role, helper.share?.kind === "slices")
    if (model === SESSION_MODEL) off.push(helper)
    else on.push({ ...helper, ...(model !== null ? { model } : {}), effort })
  }
  const start =
    on.length > 0
      ? startLine(
          agent,
          on.some((h) => h.model !== undefined),
        )
      : ""
  const asked = off.filter((h) => h.role !== "slice")
  if (asked.length === 0) return { on, off: start, start, own: "" }
  // Each brief once, then each distinct fallback once: a judge split into shares shares one, and
  // it says how the session labels work it did itself (`**Judge:** build session…`).
  const own = [
    `No ${helperRoleName(asked[0]?.role ?? "research")} subagent runs (helpers are set to This session): follow the brief yourself.`,
    ...asked.map((h) => h.brief.replace(/(?:^|\n)## Progress\n[\s\S]*?(?=\n## |$)/g, "")),
    ...new Set(asked.map((h) => h.fallback).filter((fallback) => fallback !== "")),
  ]
  return {
    on,
    off: [...own, start].filter((part) => part !== "").join("\n\n---\n\n"),
    start,
    own: own.join("\n\n---\n\n"),
  }
}
