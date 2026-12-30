// Reading each installed agent's configured subagent model, effort, and available model list.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { configPath, readConfig } from "../config.ts"
import { EFFORT_OPUS_PATH, jsonGet, roots, tomlGet } from "../install/agent-settings.ts"
import { AGENT_CAPABILITIES } from "../run/launch-spec.ts"
import { installedBinary } from "./binary.ts"
import { AGENT_NAMES, type NativeAgent } from "./ids.ts"
import { MODEL_LIST_WAIT_MS, readModelListWithin } from "./model-list.ts"
import { knownFrom, type StoredModelList } from "./model-list-store.ts"
import { stepModels, usableDefault } from "./model-values.ts"

export type SubagentAgent = NativeAgent

/**
 * The agents whose helper model and effort live in QualityLayer's own settings: every agent but
 * Claude Code and Codex, which read theirs from the agent's own settings file.
 */
export const CONFIG_AGENTS = ["pi", "opencode", "cursor", "grok", "antigravity", "copilot"] as const

export const inConfig = (agent: SubagentAgent): boolean =>
  (CONFIG_AGENTS as readonly string[]).includes(agent)

export type SubagentModels = {
  agent: SubagentAgent
  label: string
  /** Where the choice is written, for the settings page to name. */
  file: string
  models: { id: string; name: string }[]
  /** What the agent's own configuration says now; null when it sets nothing. */
  current: string | null
  /** QualityLayer's recommendation, the first of `models` unless the agent's own list says it cannot run. */
  recommended: string
  /** What an agent that lists its own models printed, and the model it would start with itself. */
  listed?: { models: string[]; own: string | null; labels?: Record<string, string> }
  /** The effort the session and its subagents run at; null when the agent's default applies. */
  effort: string | null
  efforts: string[]
  /** Its command is on PATH, so QualityLayer can start it for a review. */
  runnable: boolean
}

export const CLAUDE_KEY = ["env", "CLAUDE_CODE_SUBAGENT_MODEL"]

const unquote = (value: string | null) =>
  value === null ? null : value.replace(/^["']|["']$/g, "")

/** The catalog's models, then the ids the person added. */
const withAdded = (catalog: { id: string; name: string }[], ids: readonly string[]) => [
  ...catalog,
  ...ids.filter((id) => !catalog.some((m) => m.id === id)).map((id) => ({ id, name: id })),
]

const listedSection = (own: StoredModelList | null) =>
  own === null
    ? {}
    : {
        listed: {
          models: own.models,
          own: own.own,
          ...(own.labels ? { labels: own.labels } : {}),
        },
      }

/**
 * One agent whose choices live in QualityLayer's settings: the catalog's models, then those the agent
 * lists itself (the read waits `MODEL_LIST_WAIT_MS` at most), and the model that can run.
 */
async function configAgentModels(
  ctx: Ctx,
  agent: (typeof CONFIG_AGENTS)[number],
): Promise<SubagentModels> {
  const own = await readModelListWithin(ctx, agent, MODEL_LIST_WAIT_MS)
  // After the list: a choice that cannot run is read as the agent's own model.
  const config = await readConfig(ctx)
  const catalog = stepModels(agent)
  const named = new Set(catalog.map((model) => model.id))
  return {
    agent,
    label: AGENT_NAMES[agent],
    file: configPath(ctx),
    models: withAdded(
      [
        ...catalog,
        ...(own?.models ?? []).filter((id) => !named.has(id)).map((id) => ({ id, name: id })),
      ],
      config.addedModels[agent],
    ),
    current: config.models[agent].helpers,
    recommended: usableDefault(agent, catalog[0]?.id ?? "", knownFrom(own ?? undefined)),
    ...listedSection(own),
    effort: config.implement.defaults[agent].effort,
    efforts: [...AGENT_CAPABILITIES[agent].efforts],
    runnable: (await installedBinary(ctx, agent)) !== null,
  }
}

async function readClaudeSubagent(
  ctx: Ctx,
  claudeDir: string,
  added: readonly string[],
): Promise<SubagentModels> {
  const file = join(claudeDir, "settings.json")
  let current: string | null = null
  let effort: string | null = null
  if (await ctx.fs.exists(file)) {
    try {
      const doc = JSON.parse(await ctx.fs.readFile(file))
      const value = jsonGet(doc, CLAUDE_KEY)
      current = typeof value === "string" && value !== "" ? value : null
      const level = jsonGet(doc, EFFORT_OPUS_PATH) ?? jsonGet(doc, ["effortLevel"])
      effort = typeof level === "string" && level !== "" ? level : null
    } catch {
      current = null
    }
  }
  const models = withAdded(stepModels("claude-code"), added)
  return {
    agent: "claude-code",
    label: "Claude Code",
    file,
    models,
    current,
    recommended: models[0]?.id ?? "sonnet",
    effort,
    efforts: [...AGENT_CAPABILITIES["claude-code"].efforts],
    runnable: (await installedBinary(ctx, "claude-code")) !== null,
  }
}

async function readCodexSubagent(
  ctx: Ctx,
  codexDir: string,
  added: readonly string[],
): Promise<SubagentModels> {
  const file = join(codexDir, "config.toml")
  const text = (await ctx.fs.exists(file)) ? await ctx.fs.readFile(file) : ""
  // The models Codex caches for the account reach every picker through `listed`.
  const own = await readModelListWithin(ctx, "codex", MODEL_LIST_WAIT_MS)
  const models = withAdded(stepModels("codex"), added)
  return {
    agent: "codex",
    label: "Codex",
    file,
    models,
    ...listedSection(own),
    current: unquote(tomlGet(text, "agents", "default_subagent_model")),
    recommended: models[0]?.id ?? "gpt-6.2-sol",
    effort:
      unquote(tomlGet(text, "agents", "default_subagent_reasoning_effort")) ??
      unquote(tomlGet(text, null, "model_reasoning_effort")),
    efforts: [...AGENT_CAPABILITIES.codex.efforts],
    runnable: (await installedBinary(ctx, "codex")) !== null,
  }
}

export async function installedSubagentModels(
  ctx: Ctx,
  enabled: readonly NativeAgent[],
): Promise<SubagentModels[]> {
  const { addedModels: added } = await readConfig(ctx)
  const dirs = roots(ctx)
  if (dirs === null) return []
  const out: SubagentModels[] = []
  // An agent that was installed but never started has no configuration folder yet: it is listed too.
  const searches = new Map(enabled.map((agent) => [agent, installedBinary(ctx, agent)] as const))
  const here = async (agent: SubagentAgent, folder: string) =>
    enabled.includes(agent) &&
    ((await ctx.fs.exists(folder)) || (await searches.get(agent)) !== null)
  if (await here("claude-code", dirs.claude)) {
    out.push(await readClaudeSubagent(ctx, dirs.claude, added["claude-code"]))
  }
  if (await here("codex", dirs.codex)) {
    out.push(await readCodexSubagent(ctx, dirs.codex, added.codex))
  }
  for (const agent of CONFIG_AGENTS) {
    if (await here(agent, dirs[agent])) out.push(await configAgentModels(ctx, agent))
  }
  return out
}
