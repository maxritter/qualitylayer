// ~/.qualitylayer/config.json: the few switches a user has. Missing or broken
// files fall back to the defaults; the final approval is never configurable.
// The shape and the defaults live in config-values.ts, which the page imports.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { configDirEnvironment } from "./agents/config-dir.ts"
import { codexCacheChanged, listFile, ownModel, readIds } from "./agents/model-list-readers.ts"
import { knownFrom, storedModelLists } from "./agents/model-list-store.ts"
import {
  type KnownModels,
  type StepAgent,
  usableDefault,
  usableLaunchModel,
} from "./agents/model-values.ts"
import {
  migrateAntigravityDefaults,
  migrateStoredPatch,
  migrateV14ToV15,
  needsAntigravityMigration,
  needsV15Migration,
} from "./config-migrate.ts"
import { askedNothing, permissionDefault, withPermissionChoice } from "./config-permission.ts"
import { planningAfterSettings } from "./config-planning.ts"
import { refuseSettingsPatch } from "./config-refuse.ts"
import { AGENTS, isRecord } from "./config-rules.ts"
import { settleConfig } from "./config-settle.ts"
import { type Config, DEFAULT_CONFIG } from "./config-values.ts"

export {
  type Config,
  type CrossReviewPoint,
  designReviewOf,
  independentReviewModeOf,
  SESSION_MODEL,
  securityScansModeOf,
  type Theme,
} from "./config-values.ts"
export { refuseSettingsPatch }

export function configPath(ctx: Ctx): string {
  return join(ctx.home, "config.json")
}

/** Whether this install is from before the permission question; its record is read only when no choice is saved. */
async function fromBeforeQuestion(ctx: Ctx): Promise<boolean> {
  const record = join(ctx.home, "manifest.json")
  return askedNothing((await ctx.fs.exists(record)) ? await ctx.fs.readFile(record) : null)
}

/** The settings as the file holds them, with the defaults under what it does not name. */
async function readStoredConfig(ctx: Ctx): Promise<Config> {
  const path = configPath(ctx)
  const base: Config = { ...DEFAULT_CONFIG }
  if (!(await ctx.fs.exists(path)))
    return { ...base, ...permissionDefault(await fromBeforeQuestion(ctx)) }
  try {
    const parsed: unknown = JSON.parse(await ctx.fs.readFile(path))
    if (!isRecord(parsed)) return base
    const older = !("perm" in parsed) && (await fromBeforeQuestion(ctx))
    if (Object.keys(parsed).length === 0) return { ...base, ...permissionDefault(older) }
    let settled = settleConfig(base, migrateStoredPatch(withPermissionChoice(parsed, older)))
    const runV15 = needsV15Migration(parsed)
    const runV16 = runV15 || needsAntigravityMigration(parsed, settled)
    if (runV15) settled = migrateV14ToV15(settled)
    if (runV16) settled = migrateAntigravityDefaults(settled)
    if (runV16) {
      try {
        await ctx.fs.atomicWrite(path, `${JSON.stringify(settled, null, 2)}\n`, {
          followSymlink: true,
        })
      } catch {
        // Best-effort persistence: read-only disks still get the migrated in-memory config.
      }
    }
    return settled
  } catch {
    return base
  }
}

/** One agent's model choices, each catalog model its own list says cannot run swapped for its own model. */
function usableModels(config: Config, agent: StepAgent, from: KnownModels | null): Config {
  const use = (model: string) => usableDefault(agent, model, from)
  const launch = (model: string) => usableLaunchModel(agent, model, from)
  const { helpers, judge, design } = config.models[agent]
  const planning = config.planning.defaults[agent]
  const lastStart = config.planning.lastStart
  const build = config.implement.defaults[agent]
  return {
    ...config,
    models: {
      ...config.models,
      [agent]: { helpers: use(helpers), judge: use(judge), design: use(design) },
    },
    secondOpinion: {
      ...config.secondOpinion,
      models: {
        ...config.secondOpinion.models,
        [agent]: use(config.secondOpinion.models[agent]),
      },
    },
    planning: {
      ...config.planning,
      ...(lastStart?.agent === agent
        ? { lastStart: { ...lastStart, model: launch(lastStart.model) } }
        : {}),
      defaults: {
        ...config.planning.defaults,
        [agent]: { ...planning, model: launch(planning.model) },
      },
    },
    implement: {
      ...config.implement,
      defaults: {
        ...config.implement.defaults,
        [agent]: {
          ...build,
          orchestrator: launch(build.orchestrator),
          builder: launch(build.builder),
          subagents: launch(build.subagents),
        },
      },
    },
  }
}

async function freshCodexModels(
  ctx: Ctx,
  config: Config,
  checkedAt: number,
): Promise<KnownModels | null> {
  const env = configDirEnvironment(ctx.env, config.agents)
  if (!(await codexCacheChanged(ctx, checkedAt, env))) return null
  const text = await listFile(ctx, "codex", "models_cache.json", env)
  const listed = text === null ? [] : readIds("codex-cache", "codex", text)
  if (listed.length === 0) return null
  const own = await ownModel(ctx, "codex", "codex-config", env)
  return { listed, own: own ?? listed[0] ?? null }
}

/**
 * The settings in force. An agent that lists its own models (`modelList` in `agents.json`) may not
 * have a login for the catalog's: where its stored list is known, a choice that is a catalog model
 * missing from it becomes the model the agent itself would start with. A custom or listed model is
 * never touched. Codex can update its native catalog between reads of our list. This never starts
 * the agent.
 */
export async function readConfig(ctx: Ctx): Promise<Config> {
  const config = await readStoredConfig(ctx)
  const lists = await storedModelLists(ctx)
  const nativeCodex = lists.codex
    ? await freshCodexModels(ctx, config, lists.codex.checkedAt)
    : null
  return AGENTS.reduce((held, agent) => {
    const from = (agent === "codex" ? nativeCodex : null) ?? knownFrom(lists[agent])
    return from === null && agent !== "pi" ? held : usableModels(held, agent, from)
  }, config)
}

/** Whether the settings file names a permission level; one that cannot be read is left alone, as if it did. */
async function savesPermission(ctx: Ctx): Promise<boolean> {
  if (!(await ctx.fs.exists(configPath(ctx)))) return false
  try {
    const saved: unknown = JSON.parse(await ctx.fs.readFile(configPath(ctx)))
    return !isRecord(saved) || "perm" in saved
  } catch {
    return true
  }
}

/** Save the level an install from before the question ran with: its new record no longer tells its age. */
export async function settlePermissionChoice(ctx: Ctx): Promise<void> {
  if ((await fromBeforeQuestion(ctx)) && !(await savesPermission(ctx))) await writeConfig(ctx, {})
}

/** Choosing either answer place, or the permission level, anywhere, answers its question for good. */
function withAnsweredQuestions(patch: unknown): unknown {
  if (!isRecord(patch)) return patch
  return {
    ...("answers" in patch || "approvals" in patch ? { answerPlaceChosen: true } : {}),
    ...("perm" in patch ? { permChosen: true } : {}),
    ...patch,
  }
}

export async function writeConfig(ctx: Ctx, patch: unknown): Promise<Config> {
  const chosen = withAnsweredQuestions(patch)
  await ctx.fs.mkdir(ctx.home)
  // One writer at a time, and a rename, so no reader or writer ever sees a half-written file
  // and saves the defaults over the person's choices.
  await ctx.fs.withLock(join(ctx.home, "config.lock"), async () => {
    const next = settleConfig(await readStoredConfig(ctx), chosen)
    next.planning.lastStart = planningAfterSettings(next, patch, ctx.clock.now())
    await ctx.fs.atomicWrite(configPath(ctx), `${JSON.stringify(next, null, 2)}\n`, {
      followSymlink: true,
    })
  })
  return readConfig(ctx)
}
