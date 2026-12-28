// Migrations for Codex's native hooks: retiring legacy `peers session-hook` entries (preserving
// trust for surviving hooks whose slots shift) and moving compact-return from PostCompact to
// SessionStart/compact.

import { dirname, join } from "node:path"
import { isDeepStrictEqual } from "node:util"
import type { Ctx } from "../../ctx.ts"
import { cleanupRetiredCodexPeersHook } from "./agent-settings-codex-peers.ts"
import {
  backupFile,
  type Records,
  readText,
  roots,
  type SettingRecord,
} from "./agent-settings-core.ts"
import { runs } from "./agent-settings-hook-list.ts"
import { codexHookTrust } from "./codex-hook-trust.ts"
import { jsonGet, jsonSet } from "./settings-document.ts"

type MigrationCandidate = {
  codexDir: string
  record: SettingRecord
  key: Extract<SettingRecord["key"], { format: "json" }> & { hook: string }
  handler: { type: "command"; command: string; timeout: number }
  previousGroup: { hooks: { type: "command"; command: string; timeout: number }[] }
}

function findLegacyCompactRecord(records: Records, codexDir: string): MigrationCandidate | null {
  const record = records.applied.find(
    (entry) =>
      entry.id === "codex:compact-return-hook" && entry.file === join(codexDir, "hooks.json"),
  )
  if (record?.key.format !== "json" || record.key.hook === undefined) return null
  const hook = record.key.hook
  const key = { ...record.key, hook }
  const isPostCompact =
    isDeepStrictEqual(key.path, ["hooks", "PostCompact"]) ||
    isDeepStrictEqual(key.path, ["PostCompact"])
  if (!isPostCompact) return null
  const handler = { type: "command" as const, command: hook, timeout: 10 }
  const previousGroup = { hooks: [handler] }
  if (!Array.isArray(key.value) || !isDeepStrictEqual(key.value.at(-1), previousGroup)) return null
  return { codexDir, record, key, handler, previousGroup }
}

type ParsedHooksState = {
  text: string
  doc: Record<string, unknown>
  old: unknown[]
  path: string[]
  current: unknown
  target: unknown[]
  group: { hooks: unknown[] }
  index: number
  at: number
}

function parseLegacyHooks(text: string, candidate: MigrationCandidate): ParsedHooksState | null {
  let doc: Record<string, unknown>
  try {
    doc = JSON.parse(text)
  } catch {
    return null
  }
  const old = jsonGet(doc, candidate.key.path)
  const path = [...candidate.key.path.slice(0, -1), "SessionStart"]
  const current = jsonGet(doc, path)
  const target: unknown[] = Array.isArray(current) ? current : []
  const validShape =
    Array.isArray(old) &&
    (current === undefined || Array.isArray(current)) &&
    !target.some((group) => runs(group, candidate.key.hook))
  if (!validShape) return null
  const matches = old.filter((group) => runs(group, candidate.key.hook))
  if (matches.length !== 1) return null
  const group = matches[0] as { hooks: unknown[] }
  // Extra user handlers stay, but a changed matcher, disabled flag or command remains their choice.
  const exactGroup =
    isDeepStrictEqual({ ...group, hooks: [candidate.handler] }, candidate.previousGroup) &&
    group.hooks.filter((entry) => isDeepStrictEqual(entry, candidate.handler)).length === 1 &&
    group.hooks.filter((entry) => (entry as { command?: unknown })?.command === candidate.key.hook)
      .length === 1
  if (!exactGroup) return null
  return {
    text,
    doc,
    old,
    path,
    current,
    target,
    group,
    index: old.indexOf(group),
    at: group.hooks.findIndex((entry) => isDeepStrictEqual(entry, candidate.handler)),
  }
}

function matchesRecordedTrust(
  trust: SettingRecord | undefined,
  config: string,
  table: string,
  hash: unknown,
): boolean {
  if (!trust || trust.file !== config || trust.key.format !== "toml") return false
  return (
    trust.key.table === table &&
    trust.key.key === "trusted_hash" &&
    trust.key.value === JSON.stringify(hash)
  )
}

async function verifyManualTrust(
  ctx: Ctx,
  candidate: MigrationCandidate,
  parsed: ParsedHooksState,
  meta: {
    records: Records
    trustId: string
    trustKey: string
    config: string
    configText: string | null
    hash: unknown
  },
): Promise<boolean> {
  // A manual trust row stays personal. Admit only its unchanged native definition, not its hash
  // as authority over the new event; the normal trust path verifies the new definition separately.
  const shapeOk =
    !meta.records.seen.includes(meta.trustId) &&
    parsed.old.length === 1 &&
    parsed.group.hooks.length === 1
  const hashOk = typeof meta.hash === "string" && /^sha256:[a-f0-9]{64}$/.test(meta.hash)
  if (!shapeOk || !hashOk || ctx.runtime?.codexHooks === undefined) return false
  let listed: unknown
  try {
    listed = await ctx.runtime.codexHooks(dirname(candidate.record.file), candidate.codexDir)
  } catch {
    return false
  }
  const unchanged =
    (await readText(ctx, candidate.record.file)) === parsed.text &&
    (await readText(ctx, meta.config)) === meta.configText
  if (!unchanged) return false
  const prior = codexHookTrust(listed, candidate.codexDir, candidate.record.file, parsed.doc, [
    { event: "PostCompact", group: candidate.previousGroup },
  ])
  return prior.some(
    (entry) => entry.key === meta.trustKey && entry.trusted && entry.hash === meta.hash,
  )
}

async function trustAllowsMigration(
  ctx: Ctx,
  candidate: MigrationCandidate,
  parsed: ParsedHooksState,
  records: Records,
): Promise<{ ok: boolean; trust?: SettingRecord; trustId: string }> {
  const config = join(candidate.codexDir, "config.toml")
  const trustKey = `${candidate.record.file}:post_compact:${parsed.index}:${parsed.at}`
  const table = `hooks.state.${JSON.stringify(trustKey)}`
  const configText = await readText(ctx, config)
  const trustId = `${candidate.record.id}:trust`
  let state: unknown
  try {
    state = jsonGet(Bun.TOML.parse(configText ?? ""), ["hooks", "state", trustKey])
  } catch {
    return { ok: false, trustId }
  }
  if (jsonGet(state, ["enabled"]) === false) return { ok: false, trustId }
  const trust = records.applied.find((entry) => entry.id === trustId)
  const hash = jsonGet(state, ["trusted_hash"])
  if (trust === undefined && hash !== undefined) {
    const ok = await verifyManualTrust(ctx, candidate, parsed, {
      records,
      trustId,
      trustKey,
      config,
      configText,
      hash,
    })
    return { ok, trust, trustId }
  }
  if (trust === undefined && hash === undefined) return { ok: true, trust, trustId }
  return { ok: matchesRecordedTrust(trust, config, table, hash), trust, trustId }
}

// Until version 17: the Codex hooks of earlier installs, `peers session-hook` and PostCompact.
/** Codex 0.163 accepts context at SessionStart/compact, not at PostCompact; V15 also retires `peers session-hook`. */
export async function migrateCodexCompactReturn(
  ctx: Ctx,
  records: Records,
  kept: Map<string, string | null>,
): Promise<boolean> {
  const retired = await cleanupRetiredCodexPeersHook(ctx, records, kept)
  const dirs = roots(ctx)
  const candidate = dirs ? findLegacyCompactRecord(records, dirs.codex) : null
  const text = candidate ? await readText(ctx, candidate.record.file) : null
  const parsed = candidate && text !== null ? parseLegacyHooks(text, candidate) : null
  if (!candidate || !parsed) return retired
  const check = await trustAllowsMigration(ctx, candidate, parsed, records)
  if (!check.ok) return retired
  const hooks = parsed.group.hooks.filter((entry) => !isDeepStrictEqual(entry, candidate.handler))
  const left = parsed.old.flatMap((entry) =>
    entry !== parsed.group ? [entry] : hooks.length === 0 ? [] : [{ ...parsed.group, hooks }],
  )
  const value = [...parsed.target, { matcher: "compact", hooks: [candidate.handler] }]
  jsonSet(parsed.doc, candidate.key.path, left.length === 0 ? undefined : left)
  jsonSet(parsed.doc, parsed.path, value)
  if (!kept.has(candidate.record.file))
    kept.set(candidate.record.file, await backupFile(ctx, candidate.record.file, parsed.text))
  await ctx.fs.writeFile(candidate.record.file, `${JSON.stringify(parsed.doc, null, 2)}\n`)
  candidate.record.key = { ...candidate.key, path: parsed.path, value }
  candidate.record.previous = parsed.current ?? null
  // Keep the old trust record for uninstall, but admit the new definition's native hash afresh.
  if (check.trust !== undefined) records.seen = records.seen.filter((id) => id !== check.trustId)
  return true
}
