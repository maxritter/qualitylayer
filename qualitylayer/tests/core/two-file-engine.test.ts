// The two-file engine: every step of a new task has a step file for people and an agents' file
// (agents/NN-step.md), one schema per step says which sections live in which, and a task made
// with an earlier workflow is listed read-only and never continued.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { parseDoc } from "../../src/core/docs/frontmatter.ts"
import {
  agentFileOf,
  agentRoleOf,
  FACTORY_LAYOUT,
  isAgentFile,
  NAMES,
} from "../../src/core/docs/names.ts"
import {
  agentsTemplateFor,
  schemaForDoc,
  schemas,
  sectionFile,
  templateFrom,
} from "../../src/core/docs/schema.ts"
import { validateDoc } from "../../src/core/docs/validate.ts"
import { documentRevision } from "../../src/core/gate/revision.ts"
import { refreshPages } from "../../src/core/pages/refresh.ts"
import { resolveRepo, taskDir } from "../../src/core/paths.ts"
import { advance } from "../../src/core/task/machine.ts"
import { doctor } from "../../src/core/task/reconcile.ts"
import {
  createTask,
  EARLIER_LAYOUT_REASON,
  isCurrentLayout,
  loadTask,
} from "../../src/core/task/store.ts"
import { commands } from "../../src/main.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { keepRequest, replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"

const feature = { type: "feature" as const }

async function newTask() {
  const mem = memCtx()
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  await mem.ctx.fs.writeFile("/repo/src/main.ts", "x\n")
  await mem.ctx.fs.writeFile("/repo/scripts/build.ts", "x\n")
  const task = await createTask(mem.ctx, repo.data, "add a --version flag")
  const write = (name: string, text: string) => mem.ctx.fs.writeFile(join(task.dir, name), text)
  const read = (name: string) => mem.ctx.fs.readFile(join(task.dir, name))
  /** The Plan's words under the frontmatter the CLI wrote (the task's identity). */
  const writePlan = async (text: string) =>
    write("01-plan.md", replaceBody(await read("01-plan.md"), text))
  /** The Plan's agents' file with the request `task start` quoted. */
  const writeAgents = async (text: string) =>
    write("agents/01-plan.md", keepRequest(await read("agents/01-plan.md"), text))
  return { mem, repo: repo.data, task, write, read, writePlan, writeAgents }
}

async function errorsOf(
  w: Awaited<ReturnType<typeof newTask>>,
  name: string,
): Promise<{ rule: string; message: string; severity: string }[]> {
  const report = await validateDoc(w.mem.ctx, w.task.dir, name)
  if (!report.ok) throw new Error(report.error.message)
  return report.data.errors.filter((e) => e.severity === "error")
}

describe("the names", () => {
  test("every step has its agents' file beside its step file, same number and name", () => {
    expect(agentFileOf("plan")).toBe("agents/01-plan.md")
    expect(agentFileOf("implement")).toBe("agents/02-implement.md")
    expect(agentFileOf("verify")).toBe("agents/03-verify.md")
    for (const role of Object.keys(NAMES) as (keyof typeof NAMES)[])
      expect(agentFileOf(role)).toBe(`agents/${NAMES[role]}`)
    expect(agentRoleOf("agents/02-implement.md")).toBe("implement")
    expect(agentRoleOf("02-implement.md")).toBeNull()
    expect(agentRoleOf("agents/../01-plan.md")).toBeNull()
    // The other agents' reviews stay a separate kind of file.
    expect(isAgentFile("reviews/plan.md")).toBe(true)
  })
})

describe("one schema per step names the file of every section", () => {
  test("every section of every shipped schema says people or agents", () => {
    for (const [name, schema] of Object.entries(schemas)) {
      for (const section of schema?.sections ?? [])
        expect([name, section.heading, section.file]).toEqual([
          name,
          section.heading,
          sectionFile(section),
        ])
    }
  })

  test("the Plan's agents' sections are the build context, in the agents' file", () => {
    const people = schemaForDoc("01-plan.md", feature)
    const agents = schemaForDoc("agents/01-plan.md", feature)
    expect(agents?.sections.map((s) => s.heading)).toEqual([
      "Your request",
      "Read first",
      "Constraints",
      "Questions for helpers",
      "Findings",
      "Evidence behind the choices",
      "Contracts",
      "Decisions",
      "Code to imitate",
      "Start and test",
      "Checks",
      "Rejected approaches",
      "Risks",
      "Pitfalls",
      "Proven before the gate",
    ])
    expect(people?.sections.some((s) => sectionFile(s) === "agents")).toBe(false)
    expect(people?.sections.map((s) => s.heading)).not.toContain("Patterns to follow")
    // A bug's Plan adds its diagnosis to the agents' file; an adopted Plan keeps the build context only.
    expect(
      schemaForDoc("agents/01-plan.md", { type: "bugfix" })?.sections.map((s) => s.heading),
    ).toContain("Root cause in code")
    expect(
      schemaForDoc("agents/01-plan.md", { ...feature, origin: "existing-plan" })?.sections.map(
        (s) => s.heading,
      ),
    ).toEqual([
      "Read first",
      "Contracts",
      "Code to imitate",
      "Start and test",
      "Checks",
      "Rejected approaches",
      "Pitfalls",
    ])
  })

  test("an agents' file has no frontmatter and a file that is no step has no template", () => {
    expect(schemaForDoc("agents/01-plan.md", feature)?.frontmatter.none).toBe(true)
    const template = agentsTemplateFor("01-plan.md", feature, "Plan: a flag") ?? ""
    expect(template.startsWith("# Plan: a flag\n")).toBe(true)
    expect(template).toContain("## Checks")
    expect(template).toContain('"Start and test"')
    expect(templateFrom(schemaForDoc("01-plan.md", feature) ?? fail())).not.toContain(
      "Start and test",
    )
    expect(agentsTemplateFor("notes.md", feature, "x")).toBeUndefined()
  })
})

describe("a new task round-trips through both files", () => {
  test("it is made with the three-step layout, and both files of the Plan validate once written", async () => {
    const w = await newTask()
    expect(parseDoc(await w.read("01-plan.md")).frontmatter?.layout).toBe(FACTORY_LAYOUT)
    expect(isCurrentLayout(w.task)).toBe(true)
    await w.writePlan(TASK_PLAN)
    await w.writeAgents(TASK_PLAN_AGENTS)
    expect(await errorsOf(w, "01-plan.md")).toEqual([])
    expect(await errorsOf(w, "agents/01-plan.md")).toEqual([])
    // A path inside the task folder names the same file.
    expect(await errorsOf(w, join(w.task.dir, "agents/01-plan.md"))).toEqual([])
  })

  test("the Plan's approval digest changes when its agents' file changes", async () => {
    const w = await newTask()
    await w.writePlan(TASK_PLAN)
    await w.writeAgents(TASK_PLAN_AGENTS)
    const agents = await w.read("agents/01-plan.md")
    const before = await documentRevision(w.mem.ctx, w.task, "01-plan.md")
    await w.write("agents/01-plan.md", `${agents}\n## Pitfalls\n\nA new pitfall.\n`)
    expect(await documentRevision(w.mem.ctx, w.task, "01-plan.md")).not.toBe(before)
    await w.write("agents/01-plan.md", agents)
    expect(await documentRevision(w.mem.ctx, w.task, "01-plan.md")).toBe(before)
  })
})

describe("a task made with an earlier workflow", () => {
  const EARLIER_DISCUSS =
    "---\ntitle: Older\ntype: feature\ndepth: light\nui: false\nlayout: seven\nstage: plan\niterations: 0\n---\n\n# Older\n\n## Problem\n\nThe CLI cannot print its version.\n"

  async function earlierTask() {
    const w = await newTask()
    const dir = taskDir(w.repo.root, "2026-01-01-older")
    await w.mem.ctx.fs.writeFile(join(dir, "01-discuss.md"), EARLIER_DISCUSS)
    await w.mem.ctx.fs.writeFile(
      join(dir, "03-plan.md"),
      "# Plan\n\n## Summary\n\nThe flag.\n\n<!-- ql:reviews -->\nstale text\n<!-- /ql:reviews -->\n",
    )
    const task = await loadTask(w.mem.ctx, w.repo, "2026-01-01-older")
    if (task === null) throw new Error("the earlier task did not load")
    return { ...w, task }
  }

  test("it loads, is marked, and says why it is read-only", async () => {
    const w = await earlierTask()
    expect(isCurrentLayout(w.task)).toBe(false)
    expect(EARLIER_LAYOUT_REASON).toBe(
      "Made with the earlier seven-step workflow; it cannot be continued. Its files stay as they are: open them in Files, or start a new task.",
    )
    expect(await loadTask(w.mem.ctx, w.repo, w.task.slug)).toMatchObject({ earlier: true })
  })

  test("it cannot advance", async () => {
    const w = await earlierTask()
    const moved = await advance(w.mem.ctx, w.task, "gate_approved")
    expect(moved.ok).toBe(false)
    if (!moved.ok) expect(moved.error.code).toBe("earlier_layout")
    expect(
      parseDoc(await w.mem.ctx.fs.readFile(join(w.task.dir, "01-discuss.md"))).frontmatter,
    ).toMatchObject({
      stage: "plan",
    })
  })

  test("a refresh and a repair never write its files", async () => {
    const w = await earlierTask()
    const before = new Map(w.mem.fs.files)
    expect(await refreshPages(w.mem.ctx, w.task)).toEqual({ written: [] })
    const repaired = await doctor(w.mem.ctx, w.task, true)
    expect(repaired.repaired).toBe(false)
    expect(repaired.message).toContain(EARLIER_LAYOUT_REASON)
    expect(w.mem.fs.files).toEqual(before)
  })

  test("the CLI refuses to continue it, and next only says why", async () => {
    const w = await earlierTask()
    const ctx = {
      ...w.mem.ctx,
      env: {
        ...w.mem.ctx.env,
        get: (key: string) => (key === "QUALITYLAYER_TASK" ? w.task.slug : w.mem.ctx.env.get(key)),
      },
    }
    for (const [name, args] of [
      ["brief", []],
      ["build", ["start"]],
    ] as const) {
      const stepped = await commands[name]?.(ctx, [...args])
      expect(stepped?.ok).toBe(false)
      if (stepped && !stepped.ok) expect(stepped.error.message).toContain(EARLIER_LAYOUT_REASON)
    }
    const before = new Map(w.mem.fs.files)
    const read = await commands.next?.(ctx, [])
    expect(read?.ok && (read.data as { message: string }).message).toContain(EARLIER_LAYOUT_REASON)
    expect(w.mem.fs.files).toEqual(before)
  })
})

describe("qualitylayer read prints either file of a step", () => {
  test("the step file and its agents' file, by name", async () => {
    const w = await newTask()
    await w.writePlan(TASK_PLAN)
    await w.writeAgents(TASK_PLAN_AGENTS)
    const ctx = {
      ...w.mem.ctx,
      env: {
        ...w.mem.ctx.env,
        get: (key: string) => (key === "QUALITYLAYER_TASK" ? w.task.slug : w.mem.ctx.env.get(key)),
      },
    }
    const read = commands.read
    if (read === undefined) throw new Error("no read command")
    const people = await read(ctx, ["01-plan.md"])
    const agents = await read(ctx, ["agents/01-plan.md"])
    expect(people.ok && (people.data as { printed: string }).printed).toContain("## Summary")
    expect(agents.ok && agents.data).toMatchObject({
      file: "agents/01-plan.md",
      path: join(w.task.dir, "agents/01-plan.md"),
    })
    expect(agents.ok && (agents.data as { printed: string }).printed).toContain("## Start and test")
    // A step's agents' file that is not written yet is named in the refusal.
    const none = await read(ctx, ["agents/03-verify.md"])
    expect(none.ok).toBe(false)
    if (!none.ok) expect(none.error.message).toContain("agents/03-verify.md")
    // A file of a step that no longer exists is no task document.
    expect((await read(ctx, ["agents/04-outline.md"])).ok).toBe(false)
    expect((await read(ctx, ["agents/../01-plan.md"])).ok).toBe(false)
  })
})

function fail(): never {
  throw new Error("no schema")
}
