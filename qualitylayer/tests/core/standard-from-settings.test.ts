// Someone who comes from version 15 keeps how they work: Standard is their own workflow settings, in
// every project, until they change it on Standard's page.
import { afterAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readConfig, writeConfig } from "../../src/core/config.ts"
import { standardOverridePath } from "../../src/core/factory/overlay.ts"
import { realCtx } from "../../src/ctx.ts"
import { readStandardDefaults, writeStandardDefaults } from "../../src/server/standard-defaults.ts"

const roots: string[] = []
afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

/** The workflow part of a settings file as 15.6.0 wrote it, with every choice changed. */
const FROM_15 = {
  defaultsVersion: 16,
  gateMode: "verify-only",
  planHandover: "continue",
  designReview: "always",
  independentReview: { enabled: true, mode: "always" },
  securityScans: { enabled: false, mode: "off", advisories: "local" },
  secondOpinion: { enabled: true, plan: "off", change: "always" },
  pullRequests: { watch: false },
}
const THEIRS = {
  planApproval: "skip",
  finalApproval: "ask",
  sessionMode: "same",
  designReview: "always",
  independentReview: "always",
  securityScans: "off",
  secondOpinion: "always",
  pullRequestWatch: false,
}

async function upgraded() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-from15-")))
  roots.push(root)
  const home = join(root, "state")
  const ctx = realCtx({ cwd: root, env: { HOME: root, QUALITYLAYER_HOME: home } })
  await mkdir(home, { recursive: true })
  await writeFile(join(home, "config.json"), JSON.stringify(FROM_15))
  const shown = async () => {
    const { spec } = await readStandardDefaults(ctx, null)
    return Object.fromEntries(
      Object.keys(THEIRS).map((key) => [key, spec.parameters[key]?.default]),
    )
  }
  return { ctx, shown }
}

test("Standard shows and runs every workflow choice made in version 15", async () => {
  const { ctx, shown } = await upgraded()
  expect(await shown()).toEqual(THEIRS)
  // Nothing was converted: the settings still say it, and no second copy was written.
  expect(await readConfig(ctx)).toMatchObject(FROM_15)
  expect(await ctx.fs.exists(standardOverridePath(ctx))).toBe(false)
})

test("changing one choice leaves the others as they were", async () => {
  const { ctx, shown } = await upgraded()
  await writeStandardDefaults(ctx, null, { parameters: { securityScans: "auto" } })
  expect(await shown()).toEqual({ ...THEIRS, securityScans: "auto" })
  await writeStandardDefaults(ctx, null, { parameters: { securityScans: null } })
  expect((await shown()).securityScans).toBe("auto")
  expect((await shown()).independentReview).toBe("always")
})

test("Reset goes to the built-in defaults and keeps the models", async () => {
  const { ctx, shown } = await upgraded()
  await writeConfig(ctx, { secondOpinion: { models: { codex: "gpt-6-luna" } } })
  await writeStandardDefaults(ctx, null, { reset: true })
  const state = await readStandardDefaults(ctx, null)
  expect(await shown()).toEqual(
    Object.fromEntries(Object.keys(THEIRS).map((key) => [key, state.builtin[key]])),
  )
  expect((await readConfig(ctx)).secondOpinion.models.codex).toBe("gpt-6-luna")
})

test("Watch pull requests is the one switch Settings holds", async () => {
  const { ctx, shown } = await upgraded()
  await writeStandardDefaults(ctx, null, { parameters: { pullRequestWatch: true } })
  expect((await readConfig(ctx)).pullRequests.watch).toBe(true)
  await writeConfig(ctx, { pullRequests: { watch: false } })
  expect((await shown()).pullRequestWatch).toBe(false)
  expect(await readFile(standardOverridePath(ctx), "utf8")).not.toContain("pullRequestWatch")
})
