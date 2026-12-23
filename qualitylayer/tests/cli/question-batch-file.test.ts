// `question ask --batch --file <json>` publishes a batch from a file, `-` reads it from stdin, and the
// older `--batch-file` keeps working: a long batch with diagrams needs no inline quoting. Built
// binary, temp repository, temp HOME.
import { afterEach, beforeAll, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo | undefined
let scratch: string | undefined
beforeAll(ensureBuilt)
afterEach(() => {
  repo?.cleanup()
  repo = undefined
  if (scratch) rmSync(scratch, { recursive: true, force: true })
  scratch = undefined
})

const member = (id: string) => ({
  id,
  question: `Where should ${id} come from?`,
  choices: [{ label: "Config" }, { label: "Code" }],
  recommended: 0,
  points: [],
})
const batch = (id: string) => JSON.stringify({ id, title: "Sources", questions: [member("q1")] })

async function setup() {
  repo = await tmpRepo()
  repo.env.QUALITYLAYER_SESSION = "batch-file-session"
  await repo.run(["task", "start", "batch from a file"])
  scratch = mkdtempSync(join(tmpdir(), "ql-batch-file-"))
  return repo
}

test("--batch --file publishes the batch from a file", async () => {
  const r = await setup()
  const file = join(scratch as string, "batch.json")
  writeFileSync(file, batch("b1"))
  const asked = await r.run(["question", "ask", "--batch", "--file", file])
  expect(asked.json.ok, JSON.stringify(asked.json)).toBe(true)
  const shown = await r.run(["question", "show", "b1"])
  expect(JSON.stringify(shown.json)).toContain("q1")
})

test("the Plan brief and JSON error spell out the batch file command", async () => {
  const r = await setup()
  const brief = await r.run(["brief", "plan"])
  expect(brief.json.ok).toBe(true)
  const briefText = JSON.stringify(brief.json)
  const guidance = briefText.includes("qualitylayer question ask --batch --file <path>")
    ? briefText
    : await Bun.file(String(brief.json.instructions_ref)).text()
  expect(guidance).toContain("qualitylayer question ask --batch --file <path>")
  const file = join(scratch as string, "batch.json")
  writeFileSync(file, batch("b-file-guidance"))
  // `--file <path>` without `--batch` now dispatches to batch ask cleanly.
  expect((await r.run(["question", "ask", "--file", file])).json.ok).toBe(true)
  // Invalid JSON still returns the batch-file guidance.
  const bad = await r.run(["question", "ask", "not-json"])
  expect(bad.json.ok).toBe(false)
  expect(JSON.stringify(bad.json)).toContain(
    "For a batch file, use qualitylayer question ask --batch --file <path>",
  )
  expect((await r.run(["question", "ask", "--batch", "--file", file])).json.ok).toBe(true)
})

test("--batch --file - reads the batch from stdin", async () => {
  const r = await setup()
  const asked = await r.run(["question", "ask", "--batch", "--file", "-"], { input: batch("b2") })
  expect(asked.json.ok, JSON.stringify(asked.json)).toBe(true)
  const shown = await r.run(["question", "show", "b2"])
  expect(JSON.stringify(shown.json)).toContain("q1")
})

test("a file that cannot be read is refused in plain words", async () => {
  const r = await setup()
  const asked = await r.run([
    "question",
    "ask",
    "--batch",
    "--file",
    join(scratch as string, "no.json"),
  ])
  expect(asked.json.ok).toBe(false)
  expect(JSON.stringify(asked.json)).toContain("could not be read")
})
