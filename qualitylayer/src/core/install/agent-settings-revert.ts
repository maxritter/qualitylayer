// Reverting installer-managed agent settings back to their prior values on uninstall.

import { delimiter } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  currentValue,
  holdsOurs,
  type Key,
  readRecords,
  readText,
  type SettingRecord,
  type SettingResult,
  writeRecords,
} from "./agent-settings-core.ts"
import { withoutHook } from "./agent-settings-hook-list.ts"
import { HOOKS } from "./agent-settings-hooks.ts"
import { jsonGet, jsonSet, tomlSet } from "./settings-document.ts"

/** A key that names the file's format stays while anything else is in the file. */
function neededByOthers(doc: Record<string, unknown>, key: Key): boolean {
  return (
    key.format === "json" &&
    key.hold === true &&
    Object.keys(doc).some((name) => name !== key.path[0])
  )
}

function pruneCreatedParents(doc: Record<string, unknown>, record: SettingRecord): boolean {
  if (record.key.format !== "json") return false
  const parents = record.key.path.slice(0, -1)
  let changed = false
  for (let depth = parents.length; depth > parents.length - (record.createdObjects ?? 0); depth--) {
    const path = parents.slice(0, depth)
    const node = jsonGet(doc, path)
    if (typeof node !== "object" || node === null || Object.keys(node).length > 0) break
    jsonSet(doc, path, undefined)
    changed = true
  }
  return changed
}

async function revertJsonRecord(
  ctx: Ctx,
  record: SettingRecord,
  text: string,
  now: unknown,
): Promise<SettingResult> {
  if (record.key.format !== "json") throw new Error("Expected JSON setting record")
  const doc = JSON.parse(text) as Record<string, unknown>
  if (neededByOthers(doc, record.key))
    return {
      id: record.id,
      done: false,
      message: `${record.id}: kept, the other settings in ${record.file} need it`,
    }
  const { member, hook } = record.key
  const left =
    member !== undefined
      ? String(now)
          .split(delimiter)
          .filter((entry) => entry !== "" && entry !== member)
      : hook !== undefined
        ? withoutHook(now as unknown[], hook)
        : null
  const gone = left !== null ? left.length === 0 : record.previous === null
  const rest = hook !== undefined ? left : left?.join(delimiter)
  jsonSet(doc, record.key.path, gone ? undefined : (rest ?? record.previous))
  // Objects the installer created along the path go too, when nothing else moved in.
  pruneCreatedParents(doc, record)
  if (record.createdFile === true && Object.keys(doc).length === 0) await ctx.fs.remove(record.file)
  else await ctx.fs.writeFile(record.file, `${JSON.stringify(doc, null, 2)}\n`)
  return { id: record.id, done: true, message: `${record.id}: put back in ${record.file}` }
}

async function revertOneRecord(ctx: Ctx, record: SettingRecord): Promise<SettingResult> {
  const now = await currentValue(ctx, record.file, record.key)
  if (!holdsOurs(now, record.key)) {
    if (now === undefined && record.key.format === "json" && (record.createdObjects ?? 0) > 0) {
      const doc = JSON.parse((await readText(ctx, record.file)) ?? "{}") as Record<string, unknown>
      if (pruneCreatedParents(doc, record))
        await ctx.fs.writeFile(record.file, `${JSON.stringify(doc, null, 2)}\n`)
    }
    return {
      id: record.id,
      done: false,
      message: `${record.id}: changed since install; left as it is`,
    }
  }
  const text = (await readText(ctx, record.file)) ?? ""
  if (record.key.format === "json") return revertJsonRecord(ctx, record, text, now)
  const restored = tomlSet(
    text,
    record.key.table,
    record.key.key,
    record.previous === null ? null : String(record.previous),
    record.createdTable === true,
  )
  await ctx.fs.writeFile(record.file, restored.text)
  return { id: record.id, done: true, message: `${record.id}: put back in ${record.file}` }
}

/** Put back what the installer set (all of it, or `only` these), only where the key still holds its value. */
export async function revertAgentSettings(
  ctx: Ctx,
  only?: ReadonlySet<string>,
  { forget = false }: { forget?: boolean } = {},
): Promise<SettingResult[]> {
  const records = await readRecords(ctx)
  const chosen = (record: SettingRecord) => only === undefined || only.has(record.id)
  const results: SettingResult[] = []
  // Last set, first put back: a parent object is removed only after all settings QualityLayer added to it are gone.
  for (const record of records.applied.filter(chosen).reverse())
    results.push(await revertOneRecord(ctx, record))
  await writeRecords(ctx, {
    applied: records.applied.filter((record) => !chosen(record)),
    seen: forget ? records.seen.filter((id) => !only?.has(id)) : records.seen,
  })
  return results
}

const HOOK_IDS: ReadonlySet<string> = new Set(Object.values(HOOKS).map(({ id }) => id))

/** Reconcile installer-owned hooks and trust records against the current hook catalog. */
export async function removeRetiredHooks(ctx: Ctx) {
  const { seen } = await readRecords(ctx)
  const retired = new Set(
    seen.filter((id) => {
      const name = id.split(":")[1]
      return name?.endsWith("-hook") && !HOOK_IDS.has(name)
    }),
  )
  if (retired.size > 0) await revertAgentSettings(ctx, retired, { forget: true })
}
