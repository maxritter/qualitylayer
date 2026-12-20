import { readConfig, refuseSettingsPatch, writeConfig } from "../../core/config.ts"
import { applyHerdrSetting } from "../../core/install/herdr-panel.ts"
import { onlyInApp } from "../../core/run/contracts.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { recheckAfterChannelChange } from "../../server/update.ts"

const usage = "usage: qualitylayer settings get [<key>] | settings set <key> <value>"
const bad = (message: string) => err({ code: "bad_args", message })

const MISSING = Symbol("no such setting")
const OPTIONAL_TOP_ROOTS = new Set(["factoryRoles", "defaultFactory"])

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

/** Whether a refused `agents…` patch carries a default permission mode, at any depth it names. */
const carriesPermMode = (value: unknown): boolean =>
  isPlainObject(value) &&
  (Object.hasOwn(value, "permMode") || Object.values(value).some(carriesPermMode))

/** Where the person changes a setting the command line refuses. */
function refusedPlace(key: string, patch: unknown): string {
  const [top] = key.split(".")
  if (top === "typeFrom") return "Settings › Sessions › Who can type in a session"
  if (top === "perm" || top === "permMode" || (top === "agents" && carriesPermMode(patch)))
    return "Settings › Agents, each agent's Default permission mode"
  if (top === "otherAgent") return "Settings › Agents › Another agent"
  if (top === "customEditor") return "Settings › Git and editor › Open files and folders in"
  if (top === "terminal") return "Settings › Agents › Terminal › Shell"
  if (top === "planning") return "New task: each planning start remembers its own setup"
  return "Settings › Agents, the agent's launch"
}

function refusedMessage(key: string, patch: unknown): string {
  return `${key} is not set by an agent or the command line; the person changes it in ${refusedPlace(key, patch)}`
}

async function applySetting(
  ctx: Ctx,
  key: string,
  parts: string[],
  held: unknown,
  text: string | undefined,
): Promise<Result<unknown>> {
  const value = parseSettingValue(held, text)
  let patch: unknown = value
  for (const part of parts.toReversed()) patch = { [part]: patch }
  if (onlyInApp(patch as Record<string, unknown>)) return bad(refusedMessage(key, patch))
  const before = await readConfig(ctx)
  const refused = refuseSettingsPatch(patch, before.addedModels)
  if (refused !== null) return bad(refused)
  const after = await writeConfig(ctx, patch)
  // A new update channel is checked at once, as when it is chosen in Settings › About.
  await recheckAfterChannelChange(ctx, before, after)
  // The Herdr Desktop panel is placed or removed at once, as the next update would.
  const herdr = key === "herdr" ? await applyHerdrSetting(ctx) : null
  const saved = settingAt(after, parts)
  return ok({
    key,
    value: saved === MISSING ? value : saved,
    ...(key === "cockpit.port"
      ? { note: "The server uses it when it starts again: run qualitylayer app restart." }
      : {}),
    ...(herdr === null
      ? {}
      : {
          note: herdr.ok
            ? herdr.data
            : `Saved; the next \`qualitylayer update\` applies it (${herdr.error.message}).`,
        }),
  })
}

export async function settingsCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub, key, text] = args
  if (!((sub === "get" && args.length <= 2) || (sub === "set" && args.length === 3)))
    return bad(usage)
  const config = await readConfig(ctx)
  if (sub === "get" && key === undefined) return ok(config)
  const parts = (key ?? "").split(".")
  const held = settingAt(config, parts)
  const optionalRoot =
    sub === "set" &&
    parts.length > 0 &&
    parts.every((p) => p !== "" && p !== "__proto__" && p !== "constructor" && p !== "prototype") &&
    OPTIONAL_TOP_ROOTS.has(parts[0] ?? "")
  if (held === MISSING && !optionalRoot) return bad(`${key} is not a setting`)
  if (sub === "get") return ok({ key, value: held })
  return applySetting(ctx, key ?? "", parts, held === MISSING ? undefined : held, text)
}
