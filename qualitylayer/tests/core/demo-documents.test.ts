import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { agentFileOf, NAMES } from "../../src/core/docs/names.ts"
import { validateDoc } from "../../src/core/docs/validate.ts"
import type { ValidationError } from "../../src/ctx.ts"
import { bugDocuments, DEMO_STORY_IDS, storyDocuments } from "../../src/ui/demo/documents.ts"
import { FLAGSHIP_ARTIFACTS } from "../../src/ui/demo/flagship.ts"
import { TASK_AGENT_FILES, TASK_FILES, taskDocument } from "../../src/ui/demo/task/index.ts"
import {
  demoVerifyAgents,
  demoVerifyDocument,
  type VerifyDemoMode,
} from "../../src/ui/demo/task/verify.ts"
import { documentsFor } from "../../src/ui/demo/website-gallery.ts"
import { memCtx } from "../helpers/memCtx.ts"

// The demo's documents are what every page and every website screenshot draws from. They are held
// to the same check `qualitylayer validate` runs, so a schema that moves cannot leave the demo in
// the old order or with a lane line the new rows cannot read.

const DIR = "/repo/docs/plans/billing"

/** Every repository path the documents cite, so the stub repository holds them. */
const CITED = /(?:[\w.-]+\/)+[\w.-]+\.[a-z]{1,4}\b/g

const TASK_NEW_FILES = new Set([
  "services/gateway/src/meter.ts",
  "infra/kafka/meter-events.tf",
  "services/aggregator/src/window.ts",
])

type Skip = (name: string, error: ValidationError) => boolean

/** Validate a task's documents together: a step's schema reads its Plan for the task's facts. */
async function errorsOf(
  docs: Record<string, string>,
  skip: Skip = () => false,
  newFiles: ReadonlySet<string> = new Set(),
) {
  const cited = new Set<string>()
  for (const text of Object.values(docs))
    for (const path of text.match(CITED) ?? []) if (!newFiles.has(path)) cited.add(path)
  const mem = memCtx({
    gitRun: (args) =>
      args[0] === "ls-files" ? { code: 0, stdout: [...cited].join("\0"), stderr: "" } : undefined,
  })
  for (const path of cited) await mem.ctx.fs.writeFile(join("/repo", path), "x\n".repeat(400))
  for (const [path, render] of Object.entries(FLAGSHIP_ARTIFACTS))
    await mem.ctx.fs.writeFile(join(DIR, path), render())
  for (const [name, text] of Object.entries(docs)) await mem.ctx.fs.writeFile(join(DIR, name), text)
  const found: [string, string, string][] = []
  // An agents' file is validated with its step file.
  for (const name of Object.keys(docs).filter((file) => !file.startsWith("agents/"))) {
    const report = await validateDoc(mem.ctx, DIR, name)
    if (!report.ok) throw new Error(report.error.message)
    for (const e of report.data.errors)
      if (e.severity === "error" && !skip(name, e))
        found.push([name, e.rule, `${e.line}: ${e.message}`])
  }
  return found
}

/**
 * The Verification section is a helper's own record: the per-task verdicts and the steps to try the
 * change are not written out in the demo, which shows two short iterations.
 */
const VERIFICATION_RECORD = new Set(["verdicts-complete"])

/**
 * The usage-billing task's Verification section is a helper's own record, which the demo does not write out.
 */
const TASK_SKIP: Skip = (_name, error) => VERIFICATION_RECORD.has(error.rule)

/** The three documents of the demo task with the agents' file of each step. */
function taskDocs(): Record<string, string> {
  const docs: Record<string, string> = {}
  for (const name of [...Object.values(TASK_FILES), ...Object.values(TASK_AGENT_FILES)]) {
    const text = taskDocument(name)
    if (text !== undefined) docs[name] = text
  }
  return docs
}

const VERIFY_MODES: readonly VerifyDemoMode[] = [
  "checking",
  "red",
  "fixing",
  "asked",
  "yours",
  "rechecking",
]

describe("the demo task's documents", () => {
  test("every document validates for its step, in the schema's order", async () => {
    const docs = taskDocs()
    for (const name of Object.values(TASK_FILES))
      if (docs[name] === undefined) throw new Error(`${name} missing from the demo`)
    expect(await errorsOf(docs, TASK_SKIP, TASK_NEW_FILES)).toEqual([])
  })

  for (const mode of VERIFY_MODES) {
    test(`Verify at ${mode} validates for its step`, async () => {
      const docs = taskDocs()
      docs[TASK_FILES.verify] = demoVerifyDocument(mode)
      docs[TASK_AGENT_FILES.verify] = demoVerifyAgents(mode)
      const errors = await errorsOf(docs, TASK_SKIP, TASK_NEW_FILES)
      expect(errors.filter(([name]) => name === TASK_FILES.verify)).toEqual([])
    })
  }

  test("Verify of a light task validates for its step", async () => {
    const docs = taskDocs()
    docs[TASK_FILES.verify] = demoVerifyDocument("checking", true)
    docs[TASK_AGENT_FILES.verify] = demoVerifyAgents("checking", true)
    const errors = await errorsOf(docs, TASK_SKIP, TASK_NEW_FILES)
    expect(errors.filter(([name]) => name === TASK_FILES.verify)).toEqual([])
  })
})

/**
 * The smaller demo tasks carry one short decision, a few tasks and no task cards: what a
 * written-out build holds in depth is not what they show. Everything else holds, the order of the
 * sections and the markers first.
 */
const SHORT_TASK_DEPTH = new Set([...VERIFICATION_RECORD, "every-task-has-labels"])

describe("the demo's and the website gallery's documents in the two-file layout", () => {
  const REMOVED = [
    "## Oracle",
    "## Open questions",
    "## How each point is proved",
    "## Where the change lands",
    "## Commands the build runs",
    "## Decided by you",
    "ql-map",
    "**Risky:**",
    "**Look here:**",
  ]
  test("they keep no section of the old layout, and every step has its agents' file", () => {
    const docs = taskDocs()
    const texts = [
      ...Object.values(docs),
      ...Object.values(documentsFor("artifact")),
      ...Object.values(documentsFor("plan-questions")),
    ]
    for (const text of texts)
      for (const old of REMOVED) expect([old, text.includes(old)]).toEqual([old, false])
    for (const name of Object.values(TASK_AGENT_FILES)) expect(docs[name], name).toBeDefined()
  })
})

describe("the documents of the other demo tasks", () => {
  for (const id of DEMO_STORY_IDS) {
    test(`${id} validates for every step it has reached`, async () => {
      const docs = storyDocuments(id)
      expect(Object.keys(docs).length).toBeGreaterThan(0)
      const skip: Skip = (_name, error) => SHORT_TASK_DEPTH.has(error.rule)
      expect(await errorsOf(docs, skip)).toEqual([])
    })
  }

  test("a bug's Plan validates", async () => {
    expect(Object.keys(bugDocuments())).toEqual([NAMES.plan, agentFileOf("plan")])
    expect(await errorsOf(bugDocuments())).toEqual([])
  })
})

test("the checks of a demo task say whether a fix round ran, as its record does", () => {
  const checks = (id: string) => storyDocuments(id)["03-verify.md"] ?? ""
  // Its first review failed, was fixed and passed the recheck.
  expect(checks("export")).toContain(
    "3. Fix round · 1 round\n4. Recheck · everything checked passed",
  )
  // Shipped at the first review.
  expect(checks("audit")).toContain("3. Fix round · Not needed\n4. Recheck · Not needed")
  expect(checks("sso")).toContain("3. Fix round · 1 round\n4. Recheck · ")
  for (const id of ["export", "audit", "sso"]) expect(checks(id)).not.toContain("waiting")
})
