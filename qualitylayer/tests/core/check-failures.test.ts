// What a red check says beside the same check on the commit the task started from, and which checks may
// run beside the suite.

import { expect, test } from "bun:test"
import { compareFindings } from "../../src/core/check-failures.ts"
import { onlyReads } from "../../src/core/checks-readers.ts"
import { memCtx } from "../helpers/memCtx.ts"

test("a finding that was there before is known wherever its line moved; a second one is the task's", () => {
  const old = 'a.py:12: error: no "O_PATH"\nFound 1 error in 1 file (checked 9 source files)\n'
  const moved = old.replace("12", "40").replace("9", "10")
  expect(compareFindings(moved, old)).toEqual({ state: "known" })
  expect(compareFindings(`a.py:3: error: no "O_PATH"\n${old}`, old)).toMatchObject({ known: 1 })
  const eslint = (rows: string) => `/r/a.js\n${rows}\n✖ 2 problems (1 error, 1 warning)\n`
  const unused = "error    'x' is defined but never used  no-unused-vars"
  const [here, there] = [`  9:7  ${unused}\n`, `  1:7  ${unused}\n  2:1  warning  Old  no-old\n`]
  expect(compareFindings(eslint(here), eslint(there))).toEqual({ state: "known" })
  expect(compareFindings(eslint(here + there), eslint(there))).toMatchObject({ known: 2 })
  expect(compareFindings(`${old}Traceback: the lint crashed\n`, old)).toEqual({ state: "open" })
})

test("only a check known to read runs beside the suite; one that may write or share a port waits", async () => {
  const { ctx } = memCtx()
  const scripts = { lint: "eslint .", prelock: "gen", lock: "eslint .", fix: "eslint . --fix" }
  await ctx.fs.writeFile("/scripts/package.json", JSON.stringify({ scripts }))
  const reads = (line: string) => onlyReads(ctx, "/scripts", line)
  for (const line of ["uv run ruff check . && uv run mypy src", "bun run lint", "npx tsc --noEmit"])
    expect(await reads(line), line).toBe(true)
  for (const line of ["bun test", "tsc -b", "bun run lock", "npm run fix", "eslint . | tee a"])
    expect(await reads(line), line).toBe(false)
})
