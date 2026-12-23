// Verify fails on what the change added or worsened against its base. Debt that was there before
// never fails it, and neither does a Qlty that cannot run: that is said, never shown as passed.

import { afterEach, beforeEach, expect, mock, test } from "bun:test"
import { mkdir, rename, rm, symlink, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import * as engine from "../../src/core/code-quality/engine.ts"
import type { DeterministicVerifyReport } from "../../src/core/verify-deterministic.ts"
import { realCtx } from "../../src/ctx.ts"
import { fakeQlty, placeQltyBinary } from "../helpers/fakeQlty.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const qlty = fakeQlty()
const real = { ...engine }
mock.module("../../src/core/code-quality/engine.ts", () => ({ ...real, runQuality: qlty.run }))
const { verifyCmd } = await import("../../src/cli/commands/verify.ts")
const { acknowledgeQuality, setQualityEnabled } = await import(
  "../../src/core/code-quality/project.ts"
)

const fixtures: TmpRepo[] = []
beforeEach(() => {
  qlty.state.fail = ""
  qlty.state.status = "failed"
})
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.cleanup()
})

const OLD = "// smell return-statements 9 classify"
const NEW = "// smell function-complexity 20 load"

async function fixture() {
  const repo = await tmpRepo()
  fixtures.push(repo)
  const ctx = realCtx({ cwd: repo.repo, env: { ...repo.env, QUALITYLAYER_AGENT: "claude-code" } })
  const binary = await placeQltyBinary(ctx)
  const put = async (path: string, text: string) => {
    await mkdir(dirname(join(repo.repo, path)), { recursive: true })
    await writeFile(join(repo.repo, path), text)
  }
  const commit = async (message: string) => {
    await repo.git(["add", "."])
    await repo.git(["commit", "-qm", message])
  }
  await put("a.ts", `${OLD}\n`)
  await commit("base")
  await repo.git(["checkout", "-qb", "work"])
  const verify = async (...more: string[]) => {
    const reply = await verifyCmd(ctx, ["--no-checks", "--no-security", "--no-formal", ...more])
    if (!reply.ok || !("qlty" in reply.data)) throw new Error(JSON.stringify(reply))
    return reply.data as DeterministicVerifyReport & { note?: string }
  }
  return { repo, ctx, binary, put, commit, verify }
}

test("new debt fails with its place and id, also once committed; the fix passes", async () => {
  const f = await fixture()
  await f.put("a.ts", `${OLD}\n${NEW}\n`)
  const failed = await f.verify()
  expect(failed.ok).toBe(false)
  expect(failed.summary).toContain("qlty 1 new or worsened")
  expect(failed.note).toContain("qlty.introduced")
  expect(failed.qlty).toMatchObject({ state: "findings", findings: 2, acknowledged: [] })
  expect(failed.qlty.introduced).toEqual([
    expect.objectContaining({ path: "a.ts", line: 2, change: "new" }),
  ])
  await f.commit("adds debt")
  expect((await f.verify()).ok).toBe(false)
  await f.put("a.ts", `${OLD}\nexport const load = 1\n`)
  const fixed = await f.verify()
  expect(fixed).toMatchObject({ ok: true, qlty: { state: "clean", findings: 1, introduced: [] } })
})

test("a file renamed with its debt passes; a worse function in it fails with the metric before", async () => {
  const f = await fixture()
  await rename(join(f.repo.repo, "a.ts"), join(f.repo.repo, "b.ts"))
  expect((await f.verify()).ok).toBe(true)
  await f.put("b.ts", "// smell return-statements 12 classify\n")
  expect((await f.verify()).qlty.introduced).toEqual([
    expect.objectContaining({ path: "b.ts", change: "worsened", from: 9 }),
  ])
})

test("a false positive or debt the person accepted passes and stays listed for the reviewer", async () => {
  const f = await fixture()
  await f.put("a.ts", `${OLD}\n${NEW}\n`)
  const id = (await f.verify()).qlty.introduced[0]?.id ?? ""
  for (const [kind, reason] of [
    ["false-positive", "The table is one flat lookup"],
    ["accepted-debt", "Max keeps this until the port"],
  ] as const) {
    await acknowledgeQuality(f.ctx, id, reason, kind)
    expect(await f.verify()).toMatchObject({
      ok: true,
      qlty: { introduced: [], acknowledged: [{ id, kind, reason }] },
    })
  }
})

test("Qlty that is not installed is said to be unchecked, and Verify does not depend on it", async () => {
  const f = await fixture()
  await f.put("a.ts", `${OLD}\n${NEW}\n`)
  await rm(f.binary)
  const reply = await f.verify()
  expect(reply).toMatchObject({ ok: true, qlty: { state: "not_checked", introduced: [] } })
  expect(reply.qlty.reason).toContain("Qlty is not installed")
  expect(reply.summary).toContain("qlty not run: not installed")
  expect(reply.note).toContain("Code health was not checked: Qlty is not installed")
  expect(reply.note).toContain("does not depend on what did not run: go on")
  expect(reply.note).toContain("quality setup")
})

test("Qlty that timed out or broke is said to be unchecked, now or on the code before", async () => {
  const f = await fixture()
  await f.put("a.ts", `${OLD}\n${NEW}\n`)
  for (const [status, reason] of [
    ["timed_out", "Qlty exceeded its time budget"],
    ["failed", "Qlty reported an analysis failure"],
  ] as const) {
    qlty.state.status = status
    qlty.state.fail = reason
    const reply = await f.verify()
    expect(reply).toMatchObject({ ok: true, qlty: { state: "not_checked", reason } })
    expect(reply.summary).toContain(`qlty not run: ${reason}`)
    expect(reply.note).toContain(reason)
    expect(reply.note).not.toContain("quality setup")
  }
  // Without an answer about the code before the change, old debt would read as new.
  const run = f.ctx.git.run
  f.ctx.git.run = (cwd, args, options) =>
    args[0] === "cat-file"
      ? Promise.resolve({ code: 124, stdout: "", stderr: "git took over 1000 ms" })
      : run(cwd, args, options)
  qlty.state.fail = ""
  const reply = await f.verify()
  expect(reply).toMatchObject({ ok: true, qlty: { state: "not_checked", introduced: [] } })
  expect(reply.qlty.reason).toContain("git took over 1000 ms")
})

test("code health the person turned off, or left out of this run, is off", async () => {
  const f = await fixture()
  await f.put("a.ts", `${OLD}\n${NEW}\n`)
  expect(await f.verify("--no-qlty")).toMatchObject({ ok: true, qlty: { state: "off" } })
  await setQualityEnabled(f.ctx, false)
  const reply = await f.verify()
  expect(reply).toMatchObject({ ok: true, qlty: { state: "off" } })
  expect(reply.summary).toContain("qlty off")
})

test("a link, a file too large to read and a change without source never fail the check", async () => {
  const f = await fixture()
  await f.put("notes.md", "words\n")
  expect((await f.verify()).ok).toBe(true)
  await symlink("a.ts", join(f.repo.repo, "link.ts"))
  await f.put("bundle.js", "x".repeat(2 * 1024 * 1024 + 1))
  await f.put("c.ts", "export const c = 1\n")
  expect(await f.verify()).toMatchObject({ ok: true, qlty: { state: "clean" } })
})

test("security scans that did not run are named, never read as passed", async () => {
  const f = await fixture()
  await f.put("c.ts", "export const c = 1\n")
  const reply = await verifyCmd(f.ctx, ["--no-checks", "--security", "--no-formal"])
  if (!reply.ok || !("qlty" in reply.data)) throw new Error(JSON.stringify(reply))
  const data = reply.data as DeterministicVerifyReport & { note?: string }
  expect(data.ok).toBe(true)
  expect(data.summary).toContain("security 2 scans not run: not installed")
  expect(data.summary).not.toContain("0 finding(s)")
  expect(data.note).toContain("2 scans not run: not installed.")
  expect(data.note).toContain("qualitylayer quality setup")
})
