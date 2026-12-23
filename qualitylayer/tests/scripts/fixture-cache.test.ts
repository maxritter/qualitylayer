// A file that uses tests/helpers/fixtureCache.ts leaves nothing in its temp folder: `bun test` ends
// its process without running exit handlers, so the cache's copies must go with the file's tests
// (the runner, scripts/test.ts, names whatever is left as a leak).

import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const CACHE = join(import.meta.dir, "..", "helpers", "fixtureCache.ts")

const SUITE = `
import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { cachedRepo } from ${JSON.stringify(CACHE)}

let root = ""
test("the second user gets the first one's folder back, restored from the copy", async () => {
  const first = await cachedRepo("k", async () => {})
  root = first.root
  first.cleanup()
  const second = await cachedRepo("k", async () => {})
  expect(second.root).toBe(root)
  expect(existsSync(\`\${root}.fixture\`)).toBe(true)
  // Left busy on purpose: a test that forgot to clean up.
})
test("a second key gets its own copy", async () => {
  const other = await cachedRepo("other", async () => {})
  other.cleanup()
})
`

test("a file's fixture copies and restored folders are gone when its tests end", () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "ql-fixture-cache-")))
  try {
    const temp = join(scratch, "tmp")
    mkdirSync(temp)
    const suite = join(scratch, "suite.test.ts")
    writeFileSync(suite, SUITE)
    // The binary this run already built: building another takes longer than one test may.
    const { QUALITYLAYER_TEST_BINARY: binary } = process.env
    const run = Bun.spawnSync(["bun", "test", suite], {
      cwd: scratch,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: scratch,
        TMPDIR: temp,
        ...(binary ? { QUALITYLAYER_TEST_BINARY: binary } : {}),
      },
      stdout: "pipe",
      stderr: "pipe",
    })
    const output = `${run.stdout}${run.stderr}`
    expect(output).toContain("2 pass")
    expect(run.exitCode).toBe(0)
    expect(readdirSync(temp)).toEqual([])
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})
