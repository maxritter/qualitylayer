// Per-agent recommendation plan builders for Claude Code, Codex, and hook-file agents.

import { delimiter, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  currentValue,
  EFFORT_OPUS_PATH,
  type Key,
  MOD_SETTING,
  modFolder,
  type Plan,
  readText,
  roots,
} from "./agent-settings-core.ts"
import { hookFileAgentPlans } from "./agent-settings-file-hooks.ts"
import { hookPlan, LIVE_HOOKS } from "./agent-settings-hooks.ts"
import { claudeNativeDefaults, codexPermissionDefaults } from "./native-defaults.ts"
import { tomlGet } from "./settings-document.ts"

/** The mod's folder appended to the user's own list of plugin folders, which stays. */
async function modPlan(ctx: Ctx, file: string): Promise<Plan> {
  const folder = modFolder(ctx)
  const path = ["env", "CLAUDE_CODE_PLUGIN_DIRS"]
  const now = await currentValue(ctx, file, { format: "json", path, value: null })
  const list = typeof now === "string" ? now.split(delimiter).filter((p) => p !== "") : []
  const state: Plan["state"] =
    now !== undefined && typeof now !== "string"
      ? "kept"
      : list.includes(folder)
        ? "applied"
        : "available"
  return {
    id: MOD_SETTING,
    agent: "claude-code",
    label: "QualityLayer mod",
    why: "In Claude Code 2.1.287 or later, a band above the prompt while a review waits, a pane with the stage track and build progress, and toasts. It only reads; without it everything works through the skill.",
    file,
    change: `env.CLAUDE_CODE_PLUGIN_DIRS gains ${folder}`,
    state,
    key: { format: "json", path, value: [...list, folder].join(delimiter), member: folder },
    keptMessage: `QualityLayer mod: env.CLAUDE_CODE_PLUGIN_DIRS in ${file} is not a list of paths; left as it is.`,
  }
}

async function claudePlans(ctx: Ctx, dir: string): Promise<Plan[]> {
  if (!(await ctx.fs.exists(dir))) return []
  const file = join(dir, "settings.json")
  const out: Plan[] = [...claudeNativeDefaults(file, (await readText(ctx, file)) ?? "")]
  // Effort: high unless the user chose. Subagents inherit the session's level; a
  // top-level effortLevel in user settings does not reach Opus 5.6, so it gets its own. The id names
  // the version: a setting is set once per id, and an earlier Opus keeps its value and its record.
  for (const [id, path, label] of [
    ["claude-code:effort", ["effortLevel"], "Effort level"],
    ["claude-code:effort-opus-5-6", EFFORT_OPUS_PATH, "Effort level for Opus 5.6"],
  ] as const) {
    const effortKey: Key = { format: "json", path: [...path], value: "high" }
    const set = await currentValue(ctx, file, effortKey)
    out.push({
      id,
      agent: "claude-code",
      label,
      why: "The session and its subagents think harder by default; `/effort` still changes it any time.",
      file,
      change: `${path.join(".")} = "high"`,
      state: set === undefined ? "available" : set === "high" ? "applied" : "kept",
      ...(set !== undefined && set !== "high"
        ? {
            note: `yours is ${String(set)}`,
            keptMessage: `${label}: yours stays, yours is ${String(set)}.`,
          }
        : {}),
      key: effortKey,
    })
  }
  out.push(await modPlan(ctx, file))
  const claudeHooks = [
    "prompt",
    "activity",
    "pickerClaude",
    "ask",
    "approve",
    ...LIVE_HOOKS["claude-code"],
    "compactMark",
    "compactReturnClaude",
  ] as const
  for (const hook of claudeHooks) out.push(await hookPlan(ctx, "claude-code", file, hook))
  return out
}

async function codexModelMaxWindow(ctx: Ctx, dir: string, model: string): Promise<number | null> {
  if (model === "") return null
  const cache = await readText(ctx, join(dir, "models_cache.json"))
  if (cache === null) return null
  try {
    const models = (JSON.parse(cache) as { models?: Record<string, unknown>[] }).models ?? []
    const entry = models.find((m) => m.slug === model)
    return typeof entry?.max_context_window === "number" ? entry.max_context_window : null
  } catch {
    return null
  }
}

async function codexContextWindowPlan(
  ctx: Ctx,
  dir: string,
  file: string,
  text: string,
): Promise<Plan> {
  const model = (tomlGet(text, null, "model") ?? "").replace(/^["']|["']$/g, "")
  const max = await codexModelMaxWindow(ctx, dir, model)
  const set = tomlGet(text, null, "model_context_window")
  const current = set === null ? null : Number(set.replaceAll("_", ""))
  const note =
    max === null
      ? model === ""
        ? "no model set in config.toml"
        : `no catalog entry for ${model}`
      : current !== null && current > max
        ? `set to ${current}, above ${model}'s catalog maximum of ${max}`
        : `${model}: default ${current ?? "window"}, up to ${max}`
  return {
    id: "codex:context-window",
    agent: "codex",
    label: "Largest context window",
    why: "Fewer compactions in long planning and build sessions, at a higher cost per turn. QualityLayer keeps its state in the documents either way.",
    file,
    change: `model_context_window = ${max ?? "?"}`,
    state: max === null ? "unavailable" : current === null ? "available" : "kept",
    note,
    key: { format: "toml", table: null, key: "model_context_window", value: String(max ?? 0) },
  }
}

function codexConfigPlans(file: string, text: string): Plan[] {
  const out: Plan[] = [...codexPermissionDefaults(file, text)]
  for (const [id, table, key, label] of [
    ["codex:effort", null, "model_reasoning_effort", "Reasoning effort"],
    [
      "codex:subagent-effort",
      "agents",
      "default_subagent_reasoning_effort",
      "Reasoning effort for subagents",
    ],
  ] as const) {
    const set = tomlGet(text, table, key)
    const isHigh = set !== null && set.replace(/["']/g, "") === "high"
    out.push({
      id,
      agent: "codex",
      label,
      why: "Codex and its subagents think harder by default; you can still change it per session.",
      file,
      change: `${table !== null ? `[${table}] ` : ""}${key} = "high"`,
      state: set === null ? "available" : isHigh ? "applied" : "kept",
      ...(set !== null && !isHigh
        ? { note: `yours is ${set}`, keptMessage: `${label}: yours stays, yours is ${set}.` }
        : {}),
      key: { format: "toml", table, key, value: '"high"' },
    })
  }
  return out
}

function codexPickerPlan(file: string, text: string): Plan {
  const picker = tomlGet(text, "features", "default_mode_request_user_input")
  return {
    id: "codex:default-mode-questions",
    agent: "codex",
    label: "Questions in Terminal mode",
    why: "Codex can ask QualityLayer questions in its native picker outside Plan mode.",
    file,
    change: "[features] default_mode_request_user_input = true",
    state: picker === null ? "available" : picker === "true" ? "applied" : "kept",
    ...(picker !== null && picker !== "true"
      ? {
          note: `yours is ${picker}`,
          keptMessage: `Questions in Terminal mode: yours stays, yours is ${picker}.`,
        }
      : {}),
    key: {
      format: "toml",
      table: "features",
      key: "default_mode_request_user_input",
      value: "true",
    },
  }
}

async function codexPlans(ctx: Ctx, dir: string): Promise<Plan[]> {
  if (!(await ctx.fs.exists(dir))) return []
  const file = join(dir, "config.toml")
  const text = (await readText(ctx, file)) ?? ""
  const out: Plan[] = [
    ...codexConfigPlans(file, text),
    await codexContextWindowPlan(ctx, dir, file, text),
    codexPickerPlan(file, text),
  ]
  const hooksFile = join(dir, "hooks.json")
  const codexHooks = [
    "prompt",
    "activity",
    "pickerCodex",
    "approve",
    ...LIVE_HOOKS.codex,
    "compactMark",
    "compactReturnCodex",
  ] as const
  for (const hook of codexHooks) out.push(await hookPlan(ctx, "codex", hooksFile, hook))
  return out
}

/** Every recommendation for the agents installed on this machine, with its current state. */
export async function plans(ctx: Ctx): Promise<Plan[]> {
  const dirs = roots(ctx)
  if (dirs === null) return []
  return [
    ...(await hookFileAgentPlans(ctx, dirs)),
    ...(await claudePlans(ctx, dirs.claude)),
    ...(await codexPlans(ctx, dirs.codex)),
  ]
}
