// Hook-file agent plans (Cursor, Grok, Antigravity, Copilot): hooks, memory MCP, and Grok timeout.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { AGENT_NAMES } from "../agents/ids.ts"
import { windows, windowsHookCommand } from "../platform.ts"
import { AGENT_CAPABILITIES } from "../run/launch-spec.ts"
import {
  type FileHook,
  fileHooks,
  HOOK_FILE_AGENTS,
  type HookFileAgent,
  hookFile,
  hookFileMarkers,
  hookFilePath,
} from "./agent-hooks.ts"
import { currentValue, type Key, type Plan, readText, type roots } from "./agent-settings-core.ts"
import { memoryPlans } from "./agent-settings-file-memory.ts"
import { hookIsCurrent, runs, withCurrentHook } from "./agent-settings-hook-list.ts"
import { HOOKS, hookState } from "./agent-settings-hooks.ts"
import { tomlGet } from "./settings-document.ts"
import { agentEntry } from "./where.ts"

async function versionPlan(
  ctx: Ctx,
  agent: HookFileAgent,
  file: string,
  version: number,
): Promise<Plan> {
  const key: Key = { format: "json", path: ["version"], value: version, hold: true }
  const set = await currentValue(ctx, file, key)
  const name = AGENT_NAMES[agent]
  return {
    id: `${agent}:hooks-version`,
    integration: true,
    agent,
    label: `${name} hook file`,
    why: `${name} reads a hook file only when it names its format.`,
    file,
    change: `version = ${version}`,
    state: set === undefined ? "available" : set === version ? "applied" : "kept",
    key,
    keptMessage: `${name} hook file: version in ${file} is ${String(set)}; left as it is.`,
  }
}

const isFlat = (group: unknown) => !Array.isArray((group as { hooks?: unknown } | null)?.hooks)

async function fileHookPlan(
  ctx: Ctx,
  agent: HookFileAgent,
  file: string,
  { event, kind, matcher }: FileHook,
): Promise<Plan> {
  const { why, sub, ...hook } = HOOKS[kind]
  // A setting is set once per id, so each further event that ends a turn (Grok's) has an id of its own.
  const further = AGENT_CAPABILITIES[agent].turnEndHooks.indexOf(event) > 0
  const id = further ? `${hook.id}:${event}` : hook.id
  const label = further ? `${hook.label} (${event})` : hook.label
  const binary = agentEntry(ctx)
  const args = ["hook", sub, event, "--agent", agent]
  const forBash = windows ? binary.replaceAll("\\", "/") : binary
  const posix = `${/\s/.test(forBash) ? `"${forBash}"` : forBash} ${args.join(" ")}`
  const shell = windowsHookCommand(binary, args, { silentIfMissing: true })
  const shells = hookFile(agent).handler === "shells"
  const command = windows && !shells ? shell : posix
  const path = [...hookFile(agent).events, event]
  const now = await currentValue(ctx, file, { format: "json", path, value: null })
  const handler = shells
    ? { type: "command", bash: command, powershell: shell, timeoutSec: 10 }
    : {
        type: "command",
        command,
        timeout: 10,
        // Cursor stops following up after 5 per conversation; the stop guard has caps of its own.
        ...(agent === "cursor" && kind === "liveStop" ? { loop_limit: null } : {}),
      }
  const flat = hookFile(agent).shape === "flat" && matcher === undefined
  const entry = flat ? handler : { ...(matcher !== undefined ? { matcher } : {}), hooks: [handler] }
  const list = Array.isArray(now) ? now : []
  const state = hookState(now, command)
  const reshape = state === "applied" && !hookIsCurrent(list, command, entry)
  // A group where the agent reads a flat hook (or the reverse) never runs: that one is missing.
  const unread = reshape && !list.some((group) => runs(group, command) && isFlat(group) === flat)
  return {
    id: `${agent}:${id}`,
    integration: true,
    agent,
    label,
    why,
    file,
    change: `${path.join(".")} runs \`${command}\``,
    state: unread ? "available" : state,
    ...(reshape ? { reshape } : {}),
    key: {
      format: "json",
      path,
      value: withCurrentHook(list, command, entry),
      hook: command,
      entry,
    },
    keptMessage: `${label}: ${path.join(".")} in ${file} is not a list; left as it is.`,
  }
}

async function grokQuestionWait(ctx: Ctx, root: string): Promise<Plan> {
  const file = join(root, "config.toml")
  const table = "toolset.ask_user_question"
  const set = tomlGet((await readText(ctx, file)) ?? "", table, "timeout_enabled")
  return {
    id: "grok:question-wait",
    agent: "grok",
    label: "Questions wait for you",
    why: "Grok drops a question after 30 minutes. With no timeout it waits until you answer, wherever you are.",
    file,
    change: `[${table}] timeout_enabled = false`,
    state: set === null ? "available" : set === "false" ? "applied" : "kept",
    ...(set !== null && set !== "false"
      ? {
          note: `yours is ${set}`,
          keptMessage: `Questions wait for you: yours stays, yours is ${set}.`,
        }
      : {}),
    key: { format: "toml", table, key: "timeout_enabled", value: "false" },
  }
}

export async function hookFileAgentPlans(
  ctx: Ctx,
  dirs: NonNullable<ReturnType<typeof roots>>,
): Promise<Plan[]> {
  const out: Plan[] = []
  for (const agent of HOOK_FILE_AGENTS) {
    const root = dirs[agent]
    const { version } = hookFile(agent)
    const markers = hookFileMarkers(agent)
    let hasMarker = markers.length === 0
    for (const marker of markers) {
      if (await ctx.fs.exists(join(root, marker))) {
        hasMarker = true
        break
      }
    }
    const present = (await ctx.fs.exists(root)) && hasMarker
    if (!present) continue
    const file = hookFilePath(agent, root)
    if (version !== null) out.push(await versionPlan(ctx, agent, file, version))
    for (const hook of fileHooks(agent)) out.push(await fileHookPlan(ctx, agent, file, hook))
    out.push(...(await memoryPlans(ctx, agent, root)))
    if (agent === "grok") out.push(await grokQuestionWait(ctx, root))
  }
  return out
}
