import { readConfig, refuseSettingsPatch, writeConfig } from "../../core/config.ts"
import { applyHerdrSetting } from "../../core/install/herdr-panel.ts"
import { applyPermissionChoice } from "../../core/install/permission-choice.ts"
import { onlyInApp } from "../../core/run/contracts.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { recheckAfterChannelChange } from "../../server/update.ts"

const usage = "usage: qualitylayer settings get [<key>] | settings set <key> <value>"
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

/** Whether a refused `agents…` patch carries a default permission mode, at any depth it names. */
const carriesPermMode = (value: unknown): boolean =>
  isPlainObject(value) &&
  (Object.hasOwn(value, "permMode") || Object.values(value).some(carriesPermMode))

/** Where the person changes a setting the command line refuses. */
const PERM_MODE_PLACE = "Settings › Agents, each agent's Default permission mode"
const REFUSED_PLACES = new Map([
  ["typeFrom", "Settings › Sessions › Who can type in a session"],
  ["perm", `Setup or ${PERM_MODE_PLACE}`],
  ["permChosen", "Setup"],
  ["permMode", PERM_MODE_PLACE],
  ["otherAgent", "Settings › Agents › Another agent"],
  ["customEditor", "Settings › Git and editor › Open files and folders in"],
  ["terminal", "Settings › Agents › Terminal › Shell"],
  ["planning", "New task: each planning start remembers its own setup"],
])

function refusedPlace(key: string, patch: unknown): string {
  const [top = ""] = key.split(".")
  if (top === "agents" && carriesPermMode(patch)) return PERM_MODE_PLACE
  return REFUSED_PLACES.get(top) ?? "Settings › Agents, the agent's launch"
}

function refusedMessage(key: string, patch: unknown): string {
  return `${key} is not set by an agent or the command line; the person changes it in ${refusedPlace(key, patch)}`
}

/** Settings that reach further than the file take effect at once, as the next update would: what that did. */
async function appliedNote(ctx: Ctx, key: string): Promise<string | null> {
  if (key === "cockpit.port")
    return "The server uses it when it starts again: run qualitylayer app restart."
  const later = (why: string) => `Saved; the next \`qualitylayer update\` applies it (${why}).`
  if (key === "herdr") {
    const herdr = await applyHerdrSetting(ctx)
    return herdr.ok ? herdr.data : later(herdr.error.message)
  }
  if (key !== "perm") return null
  const applied = await applyPermissionChoice(ctx)
  if (!applied.ok) return later(applied.error.message)
  return "New sessions keep the agent's own permission prompts. A default saved for one agent stays."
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
  // Setup still asks the person after an agent made their agents stricter.
  const after = await writeConfig(
    ctx,
    key === "perm" ? { perm: value, permChosen: before.permChosen } : patch,
  )
  // A new update channel is checked at once, as when it is chosen in Settings › About.
  await recheckAfterChannelChange(ctx, before, after)
  const note = await appliedNote(ctx, key)
  const saved = settingAt(after, parts)
  const reviewer = REVIEWER_EFFORT.exec(key)?.[1]
  if (reviewer && saved === MISSING && value !== "")
    return bad(`${key} needs a reviewer that takes ${String(value)}: set ${reviewer}.agent first`)
  return ok({
    key,
    value: saved === MISSING ? value : saved,
    ...(note === null ? {} : { note }),
  })
}

const UNSAFE_KEY_PARTS = new Set(["", "__proto__", "constructor", "prototype"])
const safeKeyPart = (part: string) => !UNSAFE_KEY_PARTS.has(part)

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
    parts.every(safeKeyPart) &&
    (OPTIONAL_TOP_ROOTS.has(parts[0] ?? "") || REVIEWER_EFFORT.test(key ?? ""))
  if (held === MISSING && !optionalRoot) return bad(`${key} is not a setting`)
  if (sub === "get") return ok({ key, value: held })
  return applySetting(ctx, key ?? "", parts, held === MISSING ? undefined : held, text)
}
