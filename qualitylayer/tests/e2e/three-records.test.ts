// The records of a task through the built binary: a scripted agent carries a task through
// Implement and Verify to shipped, and nothing is written outside the three files, agents/,
// research/, reviews/, records/, evidence/ and artifacts/. Helper blocks land under their own
// headings of agents/02-implement.md and agents/03-verify.md, QualityLayer's stages read in the
// order they run, the agent's Verify file opens the final gate, and the pull request's body is
// made from it: why, what changed and how each point was proven.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { existsSync, readdirSync, realpathSync } from "node:fs"
import { join } from "node:path"
import { validateDoc } from "../../src/core/docs/validate.ts"
import { realCtx } from "../../src/ctx.ts"
import { type AgentTrace, runAgent } from "../helpers/scriptedAgent.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(240_000)

let repo: TmpRepo
afterAll(() => repo?.cleanup())

const WHY = "The CLI could not say which build runs, so users could not report one."
const AMEND_NOTE =
  "The Approach also rules out a capital -V alias, since the lower-case flag is enough."

/** What the final reply (the one that hands Verify's file to the agent) carried. */
let finalReply: Record<string, unknown> = {}
/** What `plan amend` answered. */
let amendment: Record<string, unknown> = {}

/** The task folder of a slug. */
const folderOf = (slug: string) => join(repo.repo, "docs", "plans", slug)

/** Every path in a folder, relative to it, folders included. */
function listing(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? [`${prefix}${entry.name}/`, ...listing(join(dir, entry.name), `${prefix}${entry.name}/`)]
      : [`${prefix}${entry.name}`],
  )
}

/** The text between a document's `ql:` marker lines. */
const between = (markdown: string, name: string) =>
  markdown.match(
    new RegExp(`<!-- ql:${name}[^>]*-->\\n([\\s\\S]*?)\\n?<!-- /ql:${name} -->`),
  )?.[1] ?? ""

/** The text under a `## heading`, up to the next one. */
function under(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n## ${heading}\n`)
  if (start === -1) return ""
  const next = markdown.indexOf("\n## ", start + 1)
  return markdown.slice(start, next === -1 ? undefined : next)
}

/**
 * One walk for the file: the four tests only read the records it left, so they share it instead of
 * each walking a task of its own through the binary.
 */
let walked: AgentTrace
beforeAll(async () => {
  repo = await tmpRepo()
  let amended = false
  walked = await runAgent(repo, "add a --version flag", {
    build: true,
    onLabel: async (label, trace) => {
      if (label === "final") finalReply = trace.final.json
      if (label !== "implement" || amended) return
      // The build finds one thing the Plan should say differently: a recorded amendment. The
      // Approach is the agent's to amend; the Scope is what the person agreed.
      amended = true
      const planPath = join(folderOf(trace.taskSlug), "01-plan.md")
      await Bun.write(
        planPath,
        (await Bun.file(planPath).text()).replace(
          "answers `--version` before any subcommand.",
          "answers `--version` before any subcommand, and takes no capital -V alias.",
        ),
      )
      amendment = (await repo.run(["plan", "amend", "--by", "agent", "--note", AMEND_NOTE])).json
    },
  })
  if (walked.final.json.done !== true)
    console.error(
      `walk stopped in ${walked.phases.join(" > ")}: ${JSON.stringify({ ...walked.final.json, instructions: undefined }).slice(0, 2500)}`,
    )
  expect(walked.final.json).toMatchObject({ ok: true, done: true })
  expect(amendment.ok).toBe(true)
}, 240_000)

const ROOT_ENTRIES = [
  "01-plan.md",
  "02-implement.md",
  "03-verify.md",
  "artifacts",
  "agents",
  "research",
  "reviews",
  "records",
  "evidence",
]

test("Implement and Verify write nothing outside the three files, agents/, reviews/, records/, evidence/ and artifacts/", async () => {
  const dir = folderOf(walked.taskSlug)
  for (const name of readdirSync(dir)) expect(ROOT_ENTRIES).toContain(name)
  expect(existsSync(join(dir, "agent"))).toBe(false)
  expect(listing(dir).filter((path) => /^agent(?:\/|$)/.test(path))).toEqual([])
  // No generated page, details file or note beside a record.
  expect(listing(dir).filter((path) => /details|final-checks|pr-description/.test(path))).toEqual(
    [],
  )
  // The pull request's body is written beside the records, and nowhere else.
  for (const path of listing(dir).filter((p) => !p.endsWith("/") && p.includes("/")))
    expect(
      ["agents/", "research/", "artifacts/", "reviews/", "records/", "evidence/"].some((root) =>
        path.startsWith(root),
      ),
    ).toBe(true)
}, 240_000)

test("the people's Verify file is a glance, and the helpers' blocks stand under their own headings of agents/03-verify.md", async () => {
  const dir = folderOf(walked.taskSlug)
  const verify = await Bun.file(join(dir, "03-verify.md")).text()
  expect(verify).not.toContain("Polish")
  expect(verify).not.toContain("### Iteration")
  // One numbered line per stage, in the order they run; a calm change needs no fix and no recheck.
  const stages = [...between(verify, "stages").matchAll(/^\d+\. (.+?) ·/gm)].map((m) => m[1])
  expect(stages).toEqual(["Checks and security", "Independent review", "Fix round", "Recheck"])
  expect(between(verify, "stages")).toContain("3. Fix round · Not needed\n4. Recheck · Not needed")

  const agents = await Bun.file(join(dir, "agents", "03-verify.md")).text()
  expect(under(agents, "Verification")).toContain("### Iteration 1")
  expect(under(agents, "Security")).not.toContain("### Iteration")
  expect(between(agents, "checks")).toContain("`bun test`")
  expect(between(agents, "proof")).toContain("Done means")
  // The validator accepts the records as written, section by section.
  const there = realCtx({ env: repo.env, cwd: repo.repo })
  for (const name of ["02-implement.md", "03-verify.md"]) {
    const report = await validateDoc(there, dir, name)
    expect(
      report.ok ? report.data.errors.filter((e) => e.severity === "error") : report,
      name,
    ).toEqual([])
  }
}, 240_000)

test("the build's records stand in two files: the people's sections in 02-implement.md, the agents' in agents/02-implement.md", async () => {
  const dir = folderOf(walked.taskSlug)
  const implement = await Bun.file(join(dir, "02-implement.md")).text()
  const headings = [...implement.matchAll(/^## (.+)$/gm)].map((m) => m[1])
  expect(headings).toEqual(["Summary", "Slices", "Decided while building", "Known limits"])
  // The summary's first line is the counts joined by ·, the second the state in one sentence.
  const [counts, state] = between(implement, "summary").split("\n\n")
  expect(counts).toMatch(/^\d+ of \d+ tasks? · \d+ of \d+ slices?$/)
  expect(state).toMatch(/^(Built|Building now)/)
  // The amendment is said once for the person.
  expect(between(implement, "decisions")).toContain("rules out a capital -V alias")
  expect(implement).not.toContain("Delivered")

  const agents = await Bun.file(join(dir, "agents", "02-implement.md")).text()
  expect(agents).not.toContain("## Checks")
  expect(agents).not.toContain("## Checkpoints")
  // The amendment: one note line, written once, never in a details file.
  expect(under(agents, "Notes")).toContain("Plan (amended)")
  expect(under(agents, "Notes")).not.toContain("· amended")
  expect(under(agents, "Notes")).toContain("rules out a capital -V alias")
  expect(await Bun.file(join(dir, "records", "checks.md")).text()).toContain("`bun test`")
}, 240_000)

test("the Verify file opens the final gate, and the pull request body says why, what changed and what proved it", async () => {
  expect(String(finalReply.description_file)).toEndWith("03-verify.md")
  expect(finalReply.checks_file).toBeUndefined()
  const dir = folderOf(walked.taskSlug)
  expect(existsSync(join(dir, "records", "final-checks.md"))).toBe(false)
  const verify = await Bun.file(join(dir, "03-verify.md")).text()
  for (const heading of ["Why", "Code", "Done means", "Checks", "Ship"])
    expect(verify).toContain(`## ${heading}`)
  expect(verify).not.toContain("## Try it yourself")
  expect(between(verify, "code")).toContain("2 points pass")
  expect(between(verify, "acceptance")).toStartWith("Passed the independent review")
  expect(walked.final.json.done).toBe(true)
  const shipped = (await repo.run(["ship", "--task", walked.taskSlug])).json
  expect(shipped.phase).toBe("ship")
  expect(realpathSync(String(shipped.description_file))).toBe(
    realpathSync(join(dir, "records", "pull-request-body.md")),
  )
  // The whole body: what QualityLayer counts, checks and ships stays in the Verify file.
  const body = await Bun.file(String(shipped.description_file)).text()
  // Which checks did not run depends on the tools of this computer.
  expect(body.replace(/^(2 of 2 proven).*$/m, "$1")).toBe(
    [
      "## Why",
      "",
      WHY,
      "",
      "## What changed",
      "",
      "- `app --version` prints the version.",
      "",
      "## How it was proven",
      "",
      "2 of 2 proven",
      "",
      "- **The binary prints its version**",
      "  - Run the built binary with `--version` → it prints exactly the version in package.json and exits 0",
      "- **An unknown flag still fails**",
      "  - Run the built binary with an unknown flag → it exits 1",
      "",
    ].join("\n"),
  )
}, 240_000)
