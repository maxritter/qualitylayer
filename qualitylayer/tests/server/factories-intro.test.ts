// Who is told that factories are new: someone whose home was used before 16, until they put it away.
import { expect, test } from "bun:test"
import { join } from "node:path"
import { manifestPath } from "../../src/core/install/manifest.ts"
import type { Ctx } from "../../src/ctx.ts"
import {
  readMigrationReceipt,
  writeMigrationReceipt,
} from "../../src/server/factory-migration-receipt.ts"
import { memCtx } from "../helpers/memCtx.ts"

const due = async (ctx: Parameters<typeof readMigrationReceipt>[0]) => {
  const receipt = await readMigrationReceipt(ctx)
  return receipt.status === "already-migrated" && !receipt.bannerDismissed
}

const installed = (ctx: Ctx, record: { version: string; from?: string }) =>
  ctx.fs.atomicWrite(
    manifestPath(ctx),
    JSON.stringify({ schema: 2, installed: 0, entries: [], dirs: [], ...record }),
  )

test("a new home is told nothing, licence and all", async () => {
  const { ctx } = memCtx()
  expect(await due(ctx)).toBe(false)
  await ctx.fs.mkdir(ctx.home)
  for (const name of ["licence.json", "licence-seen.json", "licence-access.json"])
    await ctx.fs.atomicWrite(join(ctx.home, name), "{}\n")
  await installed(ctx, { version: "16.0.0" })
  expect(await due(ctx)).toBe(false)
})

test("the version an install came from is kept over later installs", async () => {
  const { ctx } = memCtx()
  await ctx.fs.mkdir(ctx.home)
  await installed(ctx, { version: "16.0.1", from: "15.6.0" })
  expect(await due(ctx)).toBe(true)
})

test("a home from version 15 is told once, also after its settings were saved again", async () => {
  const { ctx } = memCtx()
  await ctx.fs.mkdir(ctx.home)
  await installed(ctx, { version: "15.6.0" })
  await ctx.fs.atomicWrite(join(ctx.home, "config.json"), '{"permChosen":true}\n')
  expect(await due(ctx)).toBe(true)
  await writeMigrationReceipt(ctx, { ...(await readMigrationReceipt(ctx)), bannerDismissed: true })
  expect(await due(ctx)).toBe(false)
})
