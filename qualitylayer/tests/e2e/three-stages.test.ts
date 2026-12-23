// A new task takes three steps, each with two files: through the built binary, a scripted agent
// walks Plan, Implement and Verify to shipped, and the task folder ends with exactly the three
// files, the agents/ folder of their agents' files, and artifacts/, research/, reviews/, records/
// and evidence/.

import { afterEach, expect, setDefaultTimeout, test } from "bun:test"
import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(240_000)

let repo: TmpRepo
afterEach(() => repo?.cleanup())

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

test("a new task walks all three stages to shipped, with three documents and an agents' file for each", async () => {
  repo = await tmpRepo()
  const walk = await runAgent(repo, "add a --version flag", { build: true })
  expect(walk.final.json.ok).toBe(true)
  // Each step's own phase, in order, with the planning session's stop before the build.
  expect(walk.phases.slice(0, 3)).toEqual(["plan", "stop:implement", "implement"])
  expect(walk.phases).toContain("verify")
  expect(walk.phases).toContain("final")

  const dir = folderOf(walk.taskSlug)
  const top = readdirSync(dir).sort()
  expect(top.filter((name) => name.endsWith(".md"))).toEqual([
    "01-plan.md",
    "02-implement.md",
    "03-verify.md",
  ])
  // Nothing else: the folders a task may hold. The agents' files are the one agents/ folder;
  // there is no separate `agent` folder anywhere.
  for (const name of top.filter((name) => !name.endsWith(".md")))
    expect(["agents", "research", "artifacts", "reviews", "records", "evidence"]).toContain(name)
  expect(existsSync(join(dir, "agent"))).toBe(false)
  expect(listing(dir).filter((path) => /^agent(?:\/|$)/.test(path))).toEqual([])
  for (const step of ["01-plan.md", "02-implement.md", "03-verify.md"])
    expect(existsSync(join(dir, "agents", step))).toBe(true)

  const plan = await Bun.file(join(dir, "01-plan.md")).text()
  expect(plan).toContain("layout: factory-v1")
  expect(plan).toContain("factory_id: ql/standard")
  expect(plan).toContain("factory_run_id: run-")
  expect(plan).toContain("stage: shipped")
  // Checks have their own record beside the build notes and review verdicts.
  expect(await Bun.file(join(dir, "records", "checks.md")).text()).toContain("# Checks")
  expect(await Bun.file(join(dir, "agents", "03-verify.md")).text()).toContain("### Iteration 1")
}, 240_000)

test("a new task starts at its Plan with its two files, and the status track draws three steps", async () => {
  repo = await tmpRepo()
  const started = await repo.run([
    "task",
    "start",
    "add a --version flag",
    "--title",
    "Add a --version flag",
    "--app",
  ])
  // The start reads where the task stands; the step's brief hands out its two files.
  expect(started.json).toMatchObject({ ok: true, step: "plan" })
  const brief = await repo.run(["brief", "plan"])
  expect(brief.json).toMatchObject({ ok: true, phase: "plan" })
  expect(String(brief.json.document)).toEndWith("01-plan.md")
  expect(String(brief.json.agents_document)).toEndWith(join("agents", "01-plan.md"))
  expect(brief.json.details).toBeUndefined()
  const slug = String(started.json.task)
  const dir = folderOf(slug)
  // A new task's folder starts with its Plan and the folder of the agents' files.
  expect(readdirSync(dir).sort()).toEqual(["01-plan.md", "agents"])

  // The status track draws three steps.
  const status = await repo.run(["status"])
  expect((status.json.track as { id: string }[]).map((s) => s.id)).toEqual([
    "plan",
    "implement",
    "verify",
  ])
})
