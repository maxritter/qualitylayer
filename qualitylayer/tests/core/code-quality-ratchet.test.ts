import { afterEach, expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { runQuality } from "../../src/core/code-quality/engine.ts"
import { RATCHET_FILE, runRatchet } from "../../src/core/code-quality/ratchet.ts"
import type { QualityResult } from "../../src/core/code-quality/types.ts"
import { realCtx } from "../../src/ctx.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const fixtures: TmpRepo[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.cleanup()
})

async function fixture() {
  const repo = await tmpRepo()
  fixtures.push(repo)
  const ctx = realCtx({ cwd: repo.repo, env: repo.env })
  const binary = join(repo.root, "fake-qlty")
  await writeFile(binary, "never executed")
  await writeFile(join(repo.repo, "a.ts"), "export const a = 1\n")
  const state = { rules: {} as Record<string, number>, version: "1.0.0", fail: false }
  const run: typeof runQuality = async (input): Promise<QualityResult> => {
    expect(input).toMatchObject({ files: ["."], mode: "duplication" })
    const base = { elapsedMs: 1, version: state.version }
    if (state.fail) return { ...base, status: "failed", reason: "broken", findings: [] }
    const findings = Object.entries(state.rules).flatMap(([rule, count]) =>
      Array.from({ length: count }, (_, line) => ({
        id: `${rule}${line}`,
        rule,
        message: rule,
        path: "a.ts",
        line: 1,
        endLine: 1,
      })),
    )
    return { ...base, status: "complete", findings }
  }
  const file = join(repo.repo, RATCHET_FILE)
  return {
    ctx,
    state,
    file,
    saved: async () => JSON.parse(await readFile(file, "utf8")),
    ratchet: (update = false) => runRatchet(ctx, { update }, { binary, run }),
  }
}

test("a missing baseline passes and says how to create it; --update writes it", async () => {
  const f = await fixture()
  f.state.rules = { "qlty:return-statements": 2, "qlty:boolean-logic": 1 }
  const missing = await f.ratchet()
  expect(missing).toMatchObject({ status: "no_baseline", total: 3, grew: [], updated: false })
  expect(missing.message).toContain("quality check --ratchet --update")
  expect(await f.ctx.fs.exists(f.file)).toBe(false)
  expect(await f.ratchet(true)).toMatchObject({ status: "held", updated: true })
  expect(await f.saved()).toEqual({
    schema: 1,
    qlty: "1.0.0",
    rules: { "qlty:boolean-logic": 1, "qlty:return-statements": 2 },
  })
})

test("a rule that grew fails even when the total fell, and --update refuses to raise it", async () => {
  const f = await fixture()
  f.state.rules = { "qlty:return-statements": 5, "qlty:boolean-logic": 1 }
  await f.ratchet(true)
  f.state.rules = { "qlty:return-statements": 1, "qlty:boolean-logic": 2 }
  for (const update of [false, true]) {
    const grew = await f.ratchet(update)
    expect(grew).toMatchObject({ status: "grew", updated: false })
    expect(grew.grew).toEqual([{ rule: "qlty:boolean-logic", baseline: 1, now: 2 }])
    expect(grew.message).toContain("qlty:boolean-logic 1 → 2")
  }
  expect((await f.saved()).rules["qlty:return-statements"]).toBe(5)
})

test("the baseline moves down with --update, and then holds there", async () => {
  const f = await fixture()
  f.state.rules = { "qlty:return-statements": 5 }
  await f.ratchet(true)
  f.state.rules = { "qlty:return-statements": 3 }
  const lower = await f.ratchet()
  expect(lower).toMatchObject({ status: "held", updated: false })
  expect(lower.message).toContain("Lower the baseline")
  expect(await f.ratchet(true)).toMatchObject({ status: "held", updated: true })
  f.state.rules = { "qlty:return-statements": 4 }
  expect((await f.ratchet()).status).toBe("grew")
})

test("another Qlty version counts again; a failed run or a damaged baseline is never a pass", async () => {
  const f = await fixture()
  f.state.rules = { "qlty:return-statements": 1 }
  await f.ratchet(true)
  f.state.rules = { "qlty:return-statements": 2 }
  f.state.version = "2.0.0"
  expect((await f.ratchet()).message).toContain("Qlty changed from 1.0.0 to 2.0.0")
  expect(await f.ratchet(true)).toMatchObject({ status: "held", updated: true })
  f.state.fail = true
  await expect(f.ratchet()).rejects.toThrow("did not complete")
  f.state.fail = false
  await mkdir(dirname(f.file), { recursive: true })
  await writeFile(f.file, "<<<<<<< conflict")
  await expect(f.ratchet(true)).rejects.toThrow("not a code-health baseline")
})

test("a whole-repository duplication run asks Qlty for every file, not for the path `.`", async () => {
  const f = await fixture()
  const seen: string[][] = []
  const input = { binary: "/qlty", root: dirname(f.file.replace("/.qualitylayer", "")) }
  for (const [mode, files] of [
    ["duplication", ["."]],
    ["duplication", ["a.ts"]],
    ["structure", ["."]],
  ] as const)
    await runQuality({ ...input, mode, files }, async (argv) => {
      seen.push(argv.slice(2) as string[])
      return { exitCode: 0, stdout: "", stderr: "" }
    })
  expect(seen).toEqual([
    ["smells", "--sarif", "--all"],
    ["smells", "--sarif", "--", "./a.ts"],
    ["smells", "--no-duplication", "--sarif", "--", "."],
  ])
})
