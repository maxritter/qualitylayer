import { isNativeAgent } from "../../core/agents/ids.ts"
import { type Config, readConfig } from "../../core/config.ts"
import { settleConfig } from "../../core/config-settle.ts"
import { applyHerdrSetting } from "../../core/install/herdr-panel.ts"
import { applyPermissionChoice } from "../../core/install/permission-choice.ts"
import { careOfSettings, loosened, mayLoosen, typedAs } from "../../core/run/asked-to-loosen.ts"
import { needsTheirWords } from "../../core/run/contracts.ts"
import { personAsked } from "../../core/run/person-asked.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { putConfig } from "../../server/api-projects.ts"
import { wishFor } from "./settings-asked.ts"
import { defaultLoosens } from "./task-start-factory.ts"

const usage =
  'usage: qualitylayer settings get [<key>] | settings set <key> <value> [--asked "<the person\'s words>"]'
const bad = (message: string) => err({ code: "bad_args", message })

const MISSING = Symbol("no such setting")
const OPTIONAL_TOP_ROOTS = new Set(["factoryRoles", "defaultFactory"])
/** Held only for a named reviewer that takes an effort. */
const REVIEWER_EFFORT = /^(secondOpinion\.reviewers\.[a-z-]+)\.effort$/

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** The value at a dotted key, or `MISSING` when the config has no such setting. */
function settingAt(config: unknown, parts: string[]): unknown {
  let held = config
  for (const part of parts) {
    if (!part || !isPlainObject(held) || !Object.hasOwn(held, part)) return MISSING
    held = held[part]
  }
  return held
}

function parseSettingValue(held: unknown, text: string | undefined): unknown {
  let value: unknown = text
  try {
    const parsed: unknown = JSON.parse(text ?? "")
    if (typeof held !== "string" || typeof parsed === "string") value = parsed
  } catch {
    /* Unquoted strings are accepted. */
  }
  // A list takes its entries separated by commas too: addedModels.pi openai/a,openai/b.
  if (Array.isArray(held) && typeof value === "string")
    value = value.split(",").map((entry) => entry.trim())
  return value
}

/** Whether the person asked for what then starts, asks or takes typing without them, or why not. */
async function askedFor(ctx: Ctx, change: Change): Promise<Result<unknown>> {
  const { key, value, asked } = change
  if (key === "permChosen" || key.startsWith("planning"))
    return bad(`${key} is not set by command: QualityLayer keeps it from Setup and New task.`)
  const wish = wishFor(key, value)
  return wish === null
    ? bad(
        `${key} holds settings that need the person's words. Set each by its own key, such as agents.codex.permMode.`,
      )
    : personAsked(ctx, { ...wish, quote: asked })
}

const later = (why: string) => `Saved; the next \`qualitylayer update\` applies it (${why}).`

/** Settings that reach further than the file take effect at once, as the next update would: what that did. */
async function appliedNote(ctx: Ctx, change: Change, before: Config): Promise<string | null> {
  if (change.key === "cockpit.port")
    return "The server uses it when it starts again: run qualitylayer app restart."
  if (change.key !== "herdr") return permissionNote(ctx, change, before)
  const herdr = await applyHerdrSetting(ctx)
  return herdr.ok ? herdr.data : later(herdr.error.message)
}

/** The permission choice reaches the agents' own settings, for all of them or for the one it is saved for. */
async function permissionNote(ctx: Ctx, { key, value }: Change, before: Config) {
  const [, agent, part] = key.split(".")
  const one = isNativeAgent(agent) && part === "permMode" ? agent : null
  // For one agent only a change to or from its own prompts reaches them, as the App's save does.
  const reaches = one
    ? (before.agents[one].permMode === "own") !== (value === "own")
    : key === "perm"
  if (!reaches) return null
  const applied = await applyPermissionChoice(ctx, one ? [one] : undefined)
  if (!applied.ok) return later(applied.error.message)
  if (one) return null
  const now = value === "own" ? "keep the agent's own permission prompts" : "follow it"
  return `New sessions ${now}. A default saved for one agent stays.`
}

type Change = { key: string; value: unknown; asked: string | undefined }

async function applySetting(
  ctx: Ctx,
  key: string,
  held: unknown,
  { text, asked }: { text: string | undefined; asked: string | undefined },
): Promise<Result<unknown>> {
  const parts = key.split(".")
  const value =
    text === "null" && key.startsWith("defaultFactory.") ? null : parseSettingValue(held, text)
  let patch: unknown = value
  for (const part of parts.toReversed()) patch = { [part]: patch }
  const change = { key, value, asked }
  if (needsTheirWords(patch as Record<string, unknown>)) {
    const allowed = await askedFor(ctx, change)
    if (!allowed.ok) return allowed
  }
  const before = await readConfig(ctx)
  const less = [
    ...loosened(careOfSettings(before), careOfSettings(settleConfig(before, patch))),
    ...(key.startsWith("defaultFactory") ? await defaultLoosens(ctx, value) : []),
  ]
  const command = typedAs(["settings", "set", key, text ?? ""])
  const agreed = await mayLoosen(ctx, less, { asked, command })
  if (!agreed.ok) return agreed
  // Setup still asks the person after an agent made their agents stricter.
  const written = await putConfig(
    ctx,
    key === "perm" && value === "own" ? { perm: value, permChosen: before.permChosen } : patch,
  )
  if (!written.ok) return written
  const after = written.data
  const note = await appliedNote(ctx, change, before)
  const saved = settingAt(after, parts)
  const reviewer = REVIEWER_EFFORT.exec(key)?.[1]
  if (reviewer && saved === MISSING && value !== "")
    return bad(`${key} needs a reviewer that takes ${String(value)}: set ${reviewer}.agent first`)
  return ok({
    key,
    value: saved === MISSING ? value : saved,
    ...(note === null ? {} : { note }),
    ...(agreed.data === null ? {} : { asked: agreed.data.message }),
  })
}

const UNSAFE_KEY_PARTS = new Set(["", "__proto__", "constructor", "prototype"])
const safeKeyPart = (part: string) => !UNSAFE_KEY_PARTS.has(part)

export async function settingsCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub, key, text, flag, asked] = args
  const sets = args.length === 3 || (args.length === 5 && flag === "--asked")
  if (!((sub === "get" && args.length <= 2) || (sub === "set" && sets))) return bad(usage)
  const config = await readConfig(ctx)
  if (sub === "get" && key === undefined) return ok(config)
  const parts = (key ?? "").split(".")
  const held = settingAt(config, parts)
  const optionalRoot =
    sub === "set" &&
    parts.length > 0 &&
    parts.every(safeKeyPart) &&
    (OPTIONAL_TOP_ROOTS.has(parts[0] ?? "") || REVIEWER_EFFORT.test(key ?? ""))
  if (held === MISSING && !optionalRoot)
    return bad(`${key} is not a setting. \`qualitylayer settings get\` shows them all.`)
  if (sub === "get") return ok({ key, value: held })
  return applySetting(ctx, key ?? "", held === MISSING ? undefined : held, { text, asked })
}
