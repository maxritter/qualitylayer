// The person's own ShipStatic key: one owner-only file in the QualityLayer home. It is optional, no
// setting names it, and nothing outside this folder of the code gets it whole.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { ownerOnlyFile } from "../platform.ts"
import { maskKey } from "../redaction.ts"
import { accountAnswers } from "./account.ts"
import { shareRefused } from "./refusal.ts"

const FILE = "shipstatic.json"
/** ShipStatic's own rule for an API key. Its deploy tokens can neither list nor delete. */
const KEY = /^ship-[0-9a-f]{32}$/

export const accountKeyFile = (ctx: Ctx): string => join(ctx.home, FILE)

type Loaded = { key: string | null; problem?: string }

export async function readAccountKey(ctx: Ctx): Promise<Loaded> {
  const path = accountKeyFile(ctx)
  if (!(await ctx.fs.exists(path))) return { key: null }
  const saved = await ctx.fs
    .readFile(path)
    .then((text) => JSON.parse(text) as { key?: unknown } | null)
    .catch(() => null)
  return typeof saved?.key === "string" && KEY.test(saved.key)
    ? { key: saved.key }
    : { key: null, problem: `${FILE} cannot be read. Enter your ShipStatic key again.` }
}

export type ShownKey = { key: string | null; problem?: string }

/** What the App and the commands show of it. */
export async function shownAccountKey(ctx: Ctx): Promise<ShownKey> {
  const { key, problem } = await readAccountKey(ctx)
  return { key: key === null ? null : maskKey(key), ...(problem ? { problem } : {}) }
}

export const noKey = () =>
  shareRefused("key", "This needs your ShipStatic key. Add it in Settings, Sharing.")

/** Saves a key ShipStatic accepts. One it does not accept, or that nobody could ask about, changes nothing. */
export async function saveAccountKey(ctx: Ctx, typed: string): Promise<Result<ShownKey>> {
  const key = typed.trim()
  if (!KEY.test(key))
    return shareRefused(
      "key",
      "This is not a ShipStatic key. It starts with ship- and has 32 more characters. Copy it again from your account.",
    )
  const answer = await accountAnswers(ctx, key)
  if (!answer.ok) return answer
  const path = accountKeyFile(ctx)
  await ctx.fs.mkdir(ctx.home)
  await ctx.fs.atomicWrite(path, `${JSON.stringify({ key })}\n`, { mode: 0o600 })
  // Windows protects a file by access rules, not mode bits.
  ownerOnlyFile(path)
  return ok({ key: maskKey(key) })
}

/** Whether ShipStatic still accepts the saved key. */
export async function testAccountKey(ctx: Ctx): Promise<Result<ShownKey>> {
  const { key } = await readAccountKey(ctx)
  if (key === null) return noKey()
  const answer = await accountAnswers(ctx, key)
  return answer.ok ? ok({ key: maskKey(key) }) : answer
}

export async function removeAccountKey(ctx: Ctx): Promise<void> {
  const path = accountKeyFile(ctx)
  if (await ctx.fs.exists(path)) await ctx.fs.remove(path)
}
