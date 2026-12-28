import { describe, expect, test } from "bun:test"
import { implementLogPath } from "../../src/core/docs/build-log.ts"
import { reportBuild } from "../../src/core/helpers.ts"
import { landingOf } from "../../src/core/pages/landing.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, loadTask, patchReadme, type Task } from "../../src/core/task/store.ts"
import { parseFinalChecks, timeline } from "../../src/core/timeline.ts"
import { parseCards as parseAuthored } from "../helpers/cardFiles.ts"
import { FIXTURE_CARDS, cardsOfSlices as outlineOfSlices } from "../helpers/fixtures.ts"
import { memCtx } from "../helpers/memCtx.ts"

const LOG = `---
type: build
---

# Build log

## Deviations

- Baseline: two tests were red before the build
- T2 (tactical): the dispatch had a second switch → both branch
- Plan (agreed): user: print the commit too

## Verification
`

const NOTES = `## Notes

### Baseline

\`tests/a.test.ts\` failed on main.

### T2 · tactical

The dispatch has a second switch in \`src/cli.ts\`.

### Plan · agreed

The user asked for the commit in the chat.
`

async function building(
  seen: string[][] = [],
): Promise<{ mem: ReturnType<typeof memCtx>; task: Task }> {
  const plan = "docs/plans/2025-09-16-add-a-version-flag"
  const mem = memCtx({
    gitRun: (args) => {
      seen.push(args)
      if (args[0] === "log" && args.includes("--reverse"))
        return {
          code: 0,
          stdout: "aaa111\x1faaa\x1fplan: x\nbbb222\x1fbbb\x1ffeat: print the version\n",
          stderr: "",
        }
      if (args[0] === "log" && args.some((a) => a.startsWith("--grep=plan: ")))
        return { code: 0, stdout: "aaa111\n", stderr: "" }
      // The commits' reads: the outline's ticks and each commit's files, one log each for the range.
      if (args[0] === "log" && args.includes("--format=%x1e%H") && args.includes("--patch"))
        return {
          code: 0,
          stdout: "\x1ebbb222\n\n@@ -1 +1 @@\n+- [x] T1 Embed\n+- [x] T2 Print\n",
          stderr: "",
        }
      if (args[0] === "log" && args.includes("--format=%x1e%H") && args.includes("--name-only"))
        return {
          code: 0,
          stdout: `\x1eaaa111\n\n${plan}/01-plan.md\n\x1ebbb222\n\nsrc/main.ts\nsrc/version.ts\n${plan}/agents/02-implement.md\n`,
          stderr: "",
        }
      if (args[0] === "diff" && args.includes("aaa111"))
        return {
          code: 0,
          stdout: `diff --git a/${plan}/01-plan.md b/${plan}/01-plan.md\n`,
          stderr: "",
        }
      return undefined
    },
  })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("no repo")
  const made = await createTask(mem.ctx, repo.data, "add a --version flag")
  await patchReadme(mem.ctx, made, { stage: "implement", base: "base0" })
  const task = (await loadTask(mem.ctx, repo.data, made.slug)) as Task
  // The notes' full text sits under `## Notes` in the same document as the record.
  await mem.ctx.fs.writeFile(implementLogPath(task), `${LOG}\n${NOTES}`)
  return { mem, task }
}

/** The fixture's two slices. */
const OUTLINE = FIXTURE_CARDS

describe("the build timeline", () => {
  test("a commit already read is not read again: the page asks on every file event", async () => {
    const seen: string[][] = []
    const { mem, task } = await building(seen)
    const outline = parseAuthored(OUTLINE)
    const first = await timeline(mem.ctx, task, outline, LOG)
    // Two processes for the whole range however many commits, never one or two per commit.
    const reads = () =>
      seen.filter((args) => args[0] === "show" || args.includes("--format=%x1e%H")).length
    expect(reads()).toBe(2)
    expect(first.commits.map((c) => [c.sha, c.tasks, c.paths])).toEqual([
      ["aaa111", [], []],
      ["bbb222", ["T1", "T2"], ["src/main.ts", "src/version.ts"]],
    ])
    const again = await timeline(mem.ctx, task, outline, LOG)
    expect(again.commits).toEqual(first.commits)
    expect(reads()).toBe(2)
  })

  test("the timeline carries where the change lands, equal to landingOf for the same Outline", async () => {
    const { mem, task } = await building()
    const outline = parseAuthored(OUTLINE)
    const view = await timeline(mem.ctx, task, outline, LOG)
    expect({ landing: view.landing, landingTests: view.landingTests }).toEqual(
      await landingOf(mem.ctx, task, outline),
    )
    const src = view.landing?.find((area) => area.area === "src")
    expect(src?.files.find((f) => f.path === "src/main.ts")?.slices).toEqual([1, 2])
    // An area carries its cards' Design entries; the page resolves them through `contracts`.
    expect(src?.design).toContain("The build passes the version in as a define")
  })

  test("an Outline with no slices yet lands nowhere", async () => {
    const { mem, task } = await building()
    const view = await timeline(
      mem.ctx,
      task,
      parseAuthored("# Outline\n\n## Summary\n\nNot yet.\n"),
      "",
    )
    expect(view.landing).toEqual([])
  })

  test("slices carry whole cards, their tree notes and the commit that finished them", async () => {
    const { mem, task } = await building()
    const outline = parseAuthored(
      OUTLINE.replace("- [ ] T1", "- [x] T1").replace("- [ ] T2", "- [x] T2"),
    )
    const view = await timeline(mem.ctx, task, outline, LOG)
    const [first, second] = view.slices
    expect(first?.commit).toBe("bbb")
    expect(second?.commit).toBeNull()
    const t2 = first?.tasks[1]
    expect(t2).toMatchObject({
      id: "T2",
      objective: "Add the branch to the dispatch.",
      proof: "bun test tests/cli.test.ts",
      design: ["One constant, one branch in the dispatch"],
    })
    expect(t2?.dod).toEqual(["the flag prints the version and exits 0"])
    expect(t2?.files).toContainEqual({ path: "src/main.ts", mark: "~", note: "--version branch" })
    expect(view.commits).toEqual([
      {
        sha: "aaa111",
        short: "aaa",
        subject: "plan: x",
        slice: null,
        tasks: [],
        files: 0,
        paths: [],
      },
      {
        sha: "bbb222",
        short: "bbb",
        subject: "feat: print the version",
        slice: 1,
        tasks: ["T1", "T2"],
        files: 2,
        paths: ["src/main.ts", "src/version.ts"],
      },
    ])
    // Every slice stands in one of the columns it can be built in.
    expect(view.columns?.flat().map(({ n }) => n)).toEqual(outline.slices.map(({ n }) => n))
    expect(view.plan.commit).toBe("aaa111")
    expect(view.plan.diff).toContain("01-plan.md")
  })

  test("the builder's line carries its task and its age; one task line per task", async () => {
    const { mem, task } = await building()
    await reportBuild(mem.ctx, task, { task: "t2", line: "bun test tests/cli.test.ts" })
    const view = await timeline(mem.ctx, task, parseAuthored(OUTLINE), "")
    expect(view.builder).toMatchObject({ task: "T2", line: "bun test tests/cli.test.ts" })
    expect(view.builder?.at).toBe(mem.clock.now())
    // The task the build reported on reads as building.
    expect(view.slices[0]?.tasks[1]?.state).toBe("building")
    expect(view.slices[0]?.tasks[0]?.state).toBe("open")
  })

  test("a line that starts with its own task id shows it once", async () => {
    const { mem, task } = await building()
    await reportBuild(mem.ctx, task, { task: "t2", line: "T2 red: bun test tests/cli.test.ts" })
    const view = await timeline(mem.ctx, task, parseAuthored(OUTLINE), "")
    expect(view.builder?.line).toBe("red: bun test tests/cli.test.ts")
  })

  test("cards built side by side keep their own start, and the latest report is the builder's line", async () => {
    const { mem, task } = await building()
    const outline = parseAuthored(
      outlineOfSlices([{}, {}, { depends: "Slice 2" }, { depends: "Slice 2" }])
        .replace("- [ ] T1", "- [x] T1")
        .replace("- [ ] T2", "- [x] T2"),
    )
    const began = mem.clock.now()
    await reportBuild(mem.ctx, task, { task: "T3", line: "writing the test" })
    await mem.clock.sleep(65_000)
    await reportBuild(mem.ctx, task, { task: "T4", line: "bun test tests/a.test.ts" })
    await mem.clock.sleep(5_000)
    await reportBuild(mem.ctx, task, { task: "T3", line: "bun test tests/b.test.ts" })

    const view = await timeline(mem.ctx, task, outline, "")
    expect(view.builder).toMatchObject({ task: "T3", line: "bun test tests/b.test.ts" })
    expect(view.builder?.at).toBe(began + 70_000)
    // An open card keeps the time of its first report; one that is done has none.
    const cards = view.slices.flatMap((slice) => slice.tasks)
    expect(cards.map((card) => card.started)).toEqual([undefined, undefined, began, began + 65_000])
  })

  test("a reopened card shows the current report, not a historical one", async () => {
    const { mem, task } = await building()
    const outline = parseAuthored(outlineOfSlices([{}, {}]))
    await reportBuild(mem.ctx, task, { task: "T1", line: "old work" })
    await mem.clock.sleep(30 * 60_000)
    await reportBuild(mem.ctx, task, { task: "T2", line: "current work" })
    const view = await timeline(mem.ctx, task, outline, "")
    expect(view.builder?.task).toBe("T2")
    expect(view.slices[0]?.tasks[0]?.checked).toBe(false)
  })

  test("final checks: steps with what to run, expect and what the agent saw; what was not verified", () => {
    const checks = parseFinalChecks(`## Try it

### 1. A user checks the version
- Do: build the binary and ask it for its version.
- Run: \`./dist/app --version\`
- Expect: the package version, exit 0
- Saw: 1.0.0 — \`evidence/it1-version.txt\`

## Not verified

- The Windows build: no Windows machine here.

## Docs

- README: the flag is documented.
`)
    expect(checks.tries).toEqual([
      {
        title: "A user checks the version",
        what: "build the binary and ask it for its version.",
        command: "./dist/app --version",
        expected: "the package version, exit 0",
        saw: "1.0.0 — `evidence/it1-version.txt`",
        evidence: ["evidence/it1-version.txt"],
      },
    ])
    expect(checks.notVerified).toEqual(["The Windows build: no Windows machine here."])
    expect(checks.docsImpact).toEqual(["README: the flag is documented."])
    // A plain list still reads as steps.
    expect(parseFinalChecks("## Try it\n\n- Run `app --help`\n").tries[0]?.command).toBe(
      "app --help",
    )
  })
})
