import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import {
  artifactCheckHelper,
  judgeHelper,
  qualityHelper,
  researchHelpers,
  TEMP_FILES,
  withBriefFiles,
} from "../../src/core/briefs.ts"
import type { ReaderPackage } from "../../src/core/build-package.ts"
import { judgeShares } from "../../src/core/docs/rules/judge-shares.ts"
import type { Task } from "../../src/core/task/store.ts"
import type { Assignment } from "../../src/core/verification.ts"
import { parseCards } from "../helpers/cardFiles.ts"
import { cardsOfSlices } from "../helpers/fixtures.ts"
import { bigCards } from "../helpers/judgeShares.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { TASK_CARDS, TASK_PLAN, TASK_PLAN_AGENTS, TASK_QUESTIONS } from "../helpers/taskDocs.ts"

const task = {
  slug: "t",
  dir: "/repo/docs/plans/t",
  frame: "01-plan.md",
  repoRoot: "/repo",
  runtimeDir: "/rt",
  type: "feature",
  ui: false,
  overrides: [],
} as unknown as Task

const pkg: ReaderPackage = {
  read: ["/repo/docs/plans/t/01-plan.md"],
  onDemand: ["/repo/docs/plans/t/02-implement.md"],
}
const assignment = { id: "a1", iteration: 1, revision: "r1" } as unknown as Assignment
describe("every helper's shared footer", () => {
  test("says the helper sends no message while it works: its last message is the report", () => {
    // A Codex session polled its helpers' messages every 10–60 s; each poll is a full turn.
    // The topic headings became one `## Rules` section; the messages rule is its list item.
    expect(TEMP_FILES).toContain("- Messages: none while you work")
    expect(TEMP_FILES).toContain("your last message is your report")
    // A helper that can only return text still has a move.
    expect(TEMP_FILES).toContain("the session records it")
    expect(judgeHelper(task, 1, "base", "git diff base", pkg, assignment).brief).toContain(
      "## Rules",
    )
  })
})

describe("what a reviewer is told to judge", () => {
  const brief = () => judgeHelper(task, 1, "base", "git diff base", pkg, assignment).brief

  test("a Plan is judged by its Done means steps and the diff", () => {
    expect(brief()).not.toContain("also judge these")
    expect(brief()).not.toContain("one `dod T<n>` line per card")
    expect(brief()).toContain("acceptance A1")
  })

  test("the first round has no rerun words", () => {
    expect(brief()).not.toContain("On this rerun:")
  })
})

/** The Plan's two files with the numbered questions for its research helpers. */
async function withQuestions(mem: ReturnType<typeof memCtx>) {
  await mem.ctx.fs.writeFile(join(task.dir, "01-plan.md"), TASK_PLAN)
  await mem.ctx.fs.writeFile(
    join(task.dir, "agents/01-plan.md"),
    `${TASK_PLAN_AGENTS}\n${TASK_QUESTIONS}`,
  )
}

describe("every helper brief", () => {
  test("research questions go to blind helpers, one group each", async () => {
    const mem = memCtx()
    await withQuestions(mem)
    const helpers = await researchHelpers(mem.ctx, task)
    expect(helpers.length).toBeGreaterThan(0)
    for (const helper of helpers) expect(helper.role).toBe("research")
    expect(helpers.map((h) => h.brief).join("\n")).toContain(
      "How does the CLI parse its arguments today?",
    )
  })
})

describe("a helper's brief is a file", () => {
  test("the research helper's brief_file preserves its exact body after the CLI binding header", async () => {
    const mem = memCtx()
    await withQuestions(mem)
    const originals = await researchHelpers(mem.ctx, task)
    const helpers = await withBriefFiles(mem.ctx, task, originals)
    expect(helpers.length).toBeGreaterThan(0)
    for (const helper of helpers) {
      expect(helper.brief_file).toBe(join(task.runtimeDir, "briefs", `${helper.id}.md`))
      expect(await mem.ctx.fs.readFile(String(helper.brief_file))).toEndWith(
        String(originals.find((original) => original.id === helper.id)?.brief),
      )
    }
  })
})
describe("the record of a task", () => {
  const steps = task

  test("the quality and judge briefs name agents/03-verify.md to record in, and the Implement agents' file as context", () => {
    const brief = qualityHelper(steps, {
      base: "base",
      diff: "git diff base",
      pkg,
      id: "q-security-1",
    }).brief
    expect(brief).toContain("The record you write in is `/repo/docs/plans/t/agents/03-verify.md`")
    expect(brief).toContain("`/repo/docs/plans/t/agents/02-implement.md`")
    const judge = judgeHelper(steps, 2, "base", "git diff base", pkg, assignment, {
      progress: "j2-x",
    }).brief
    expect(judge).toContain("`## Verification` section of `/repo/docs/plans/t/agents/03-verify.md`")
    expect(judge).not.toContain("agents/02-implement.md")
  })

  test("a filed Security brief names its record file, not a placeholder", async () => {
    const mem = memCtx()
    const security = qualityHelper(steps, { base: "base", diff: "git diff base", pkg, id: "q-s" })
    const [filed] = await withBriefFiles(mem.ctx, steps, [
      { ...security, brief: `${security.brief}\n\nAppend under \`agents/{verify_doc}\`.` },
    ])
    const written = await mem.ctx.fs.readFile(String(filed?.brief_file))
    expect(written).not.toContain("{verify_doc}")
    expect(written).toContain("agents/03-verify.md")
  })
})

describe("the judge", () => {
  test("records the assignment verbatim, in the build log, and never moves the build", () => {
    const brief = judgeHelper(task, 2, "base", "git diff base", pkg, assignment, {
      progress: "j2-x",
    }).brief
    expect(brief).toContain("**Assignment:** a1")
    // It copies no hash: QualityLayer stamps the revision from the assignment.
    expect(brief).not.toContain("**Revision:**")
    expect(brief).not.toContain("r1")
    expect(brief).toContain("`### Iteration 2`")
    expect(brief).toContain("/repo/docs/plans/t/agents/03-verify.md")
    expect(brief).toContain("qualitylayer progress done --agent j2-x")
    expect(brief).toContain("never run `qualitylayer next`")
  })

  test("its time grows with the tasks", () => {
    const of = (slices: number) =>
      judgeHelper(task, 1, "base", "git diff base", pkg, {
        ...assignment,
        outline: parseCards(cardsOfSlices(Array.from({ length: slices }, () => ({})))),
      } as Assignment)
    const small = of(3)
    const large = of(27)
    expect(large.minutes).toBeGreaterThan(small.minutes ?? 0)
    // The old fixed ten minutes could not cover 27 tasks.
    expect(large.minutes).toBeGreaterThan(10)
  })

  test("a build too large for one judge gives each judge its share", () => {
    const shares = judgeShares(parseCards(bigCards(8, 5)))
    expect(shares.length).toBeGreaterThan(1)
    const first = shares[0]
    if (first === undefined) return
    const brief = judgeHelper(task, 1, "base", "git diff base", pkg, assignment, {
      share: first,
    }).brief
    expect(brief).toContain(`### Iteration 1 · share ${first.n}`)
    // One judge reaches a build of the fixture's size alone.
    expect(judgeShares(parseCards(TASK_CARDS))).toEqual([])
  })
})

describe("the person's instructions in a helper's brief", () => {
  async function filed(withFiles: boolean) {
    const mem = memCtx()
    if (withFiles) {
      await mem.ctx.fs.atomicWrite(
        join(mem.ctx.home, "instructions.md"),
        "MINE-ALL\n\n## Verify\n\nVERIFY-ONLY\n\n## Implement\n\nBUILD-ONLY\n",
      )
    }
    const judge = judgeHelper(task, 1, "base", "git diff base", pkg, assignment, {
      progress: "j1-x",
    })
    const second = judgeHelper(task, 2, "base", "git diff base", pkg, assignment, {
      progress: "j2-x",
    })
    const written = await withBriefFiles(mem.ctx, task, [judge, second])
    const briefs = await Promise.all(written.map((h) => mem.ctx.fs.readFile(h.brief_file)))
    return { mem, briefs }
  }
  const named = (brief: string) =>
    /Read `([^`]+)` in full/.exec(brief.split("## The person's instructions")[1] ?? "")?.[1]

  test("each role names the file of its step, shared by helpers of one step, and holds no text", async () => {
    const { mem, briefs } = await filed(true)
    const [judge, second] = briefs as [string, string]
    const judgeFile = named(judge)
    expect(named(second)).toBe(judgeFile)
    expect(await mem.ctx.fs.readFile(String(judgeFile))).toContain("VERIFY-ONLY")
    expect(await mem.ctx.fs.readFile(String(judgeFile))).not.toContain("BUILD-ONLY")
    for (const brief of briefs) {
      expect(brief).not.toContain("MINE-ALL")
      const section = brief.slice(brief.indexOf("## The person's instructions"))
      expect(Buffer.byteLength(section)).toBeLessThan(400)
    }
  })

  test("with no instructions there is no section and no file", async () => {
    const { mem, briefs } = await filed(false)
    for (const brief of briefs) expect(brief).not.toContain("## The person's instructions")
    expect([...mem.fs.files.keys()].filter((path) => path.includes("instructions-"))).toEqual([])
  })
})

describe("the design check's brief", () => {
  test("tells the helper to save its own report with helper result", () => {
    const helper = artifactCheckHelper(task, {
      id: "dc-1",
      name: "list",
      file: "/repo/docs/plans/t/artifacts/list.html",
      shots: [{ width: 1440, theme: "light", out: "/rt/list-1440-light.png" }],
      doneMeans: "1. A person sees the status.",
    })
    expect(helper.brief).toContain("helper result")
    expect(helper.brief).toContain("--file")
    expect(helper.brief).not.toContain("the lead saves it")
  })
})

describe("the reviewer's brief carries what the build left for it", () => {
  const BUILD = [
    "# Build for agents",
    "",
    "## Resume",
    "",
    "RESUME-ONLY: slice 2 is next.",
    "",
    "## Environment",
    "",
    "Start the server with PORT=4177 and the fixture in tests/fixtures/app.",
    "",
    "## Notes",
    "",
    "- T1 (tactical): NOTES-ONLY, nothing you approved changes.",
    "",
    "## For Verify",
    "",
    "Open http://localhost:4177/list with the `seed` fixture loaded.",
    "",
    "## Checks",
    "",
    "- CHECKS-ONLY · r1 · `bun test` · exit 0",
    "",
  ].join("\n")

  const VERIFY = [
    "# Verify for agents",
    "",
    "## Verification",
    "",
    "### Iteration 1",
    "",
    "**Judge:** fresh helper",
    "**Assignment:** a0",
    "",
    "- [PASS] check all: PASS-LINE the suite passes",
    "- [FAIL] scenario 2: FAIL-LINE the count prints 0",
    "- [MISSING] dod T3: MISSING-LINE no test covers the flag",
    "- [NOTE] review: NOTE-LINE a naming nit",
    "",
    "**Result:** fail",
    "",
  ].join("\n")

  async function briefOf(files: Record<string, string>, given: Assignment = assignment) {
    const mem = memCtx()
    for (const [name, content] of Object.entries(files))
      await mem.ctx.fs.writeFile(join(task.dir, name), content)
    const helper = judgeHelper(task, given.iteration, "base", "git diff base", pkg, given, {
      progress: "j-x",
    })
    const [filed] = await withBriefFiles(mem.ctx, task, [helper])
    return mem.ctx.fs.readFile(String(filed?.brief_file))
  }

  test("working-tree and selected-commit judge briefs give HEAD different meanings", async () => {
    const head = "abc123"
    const worktree = await briefOf(
      {},
      {
        ...assignment,
        source: null,
        head,
        note: "Read and run the current working tree in full, including local edits.",
      },
    )
    expect(worktree).toContain("current working tree in full, including local edits")
    expect(worktree).toContain(`Working-tree HEAD at assignment: \`${head}\``)
    expect(worktree).not.toContain("Judged commit:")
    expect(worktree).not.toContain("Selected review commit:")

    const selected = await briefOf(
      {},
      {
        ...assignment,
        source: null,
        head,
        recovery: "selected",
      },
    )
    expect(selected).toContain(`Selected review commit: \`${head}\``)
    expect(selected).not.toContain("Working-tree HEAD at assignment:")
  })

  test("a judge writes a Verify verdict block via verdict finish in addition to its CLI receipt", async () => {
    const brief = await briefOf({})
    expect(brief).toContain("This command saves a receipt.")
    expect(brief).toContain("qualitylayer verdict finish")
    expect(brief).toContain(
      "to write and validate your assigned Verify iteration or share block in one step.",
    )
  })

  test("For Verify and Environment of the Implement agents' file are pasted, each under its own heading", async () => {
    const brief = await briefOf({ "agents/02-implement.md": BUILD })
    expect(brief).toContain("## The build's Environment\n\nStart the server with PORT=4177")
    expect(brief).toContain("## The build's For Verify\n\nOpen http://localhost:4177/list")
    // Only those two parts: the rest of the file stays on demand.
    expect(brief).not.toContain("RESUME-ONLY")
    expect(brief).not.toContain("NOTES-ONLY")
    expect(brief).not.toContain("CHECKS-ONLY")
  })

  test("a part the build did not write is left out, and a build with no file does not refuse", async () => {
    const onlyEnvironment = BUILD.replace(/## For Verify[\s\S]*?(?=## Checks)/, "")
    const brief = await briefOf({ "agents/02-implement.md": onlyEnvironment })
    expect(brief).toContain("## The build's Environment\n\nStart the server")
    expect(brief).not.toContain("The build's For Verify")
    const bare = await briefOf({})
    expect(bare).not.toContain("The build's For Verify")
    expect(bare).not.toContain("The build's Environment")
    expect(bare).toContain("## Your assignment")
  })

  test("the first round holds no failed lines", async () => {
    const brief = await briefOf({ "agents/02-implement.md": BUILD, "agents/03-verify.md": VERIFY })
    expect(brief).not.toContain("FAIL-LINE")
    expect(brief).not.toContain("the lines that did not pass")
  })

  test("a later round holds the lines the previous round did not pass, and no passing line", async () => {
    const brief = await briefOf(
      { "agents/02-implement.md": BUILD, "agents/03-verify.md": VERIFY },
      { ...assignment, iteration: 2, after: { iteration: 1, head: "h1" } } as unknown as Assignment,
    )
    expect(brief).toContain("## Iteration 1: the lines that did not pass")
    expect(brief).toContain("- [FAIL] scenario 2: FAIL-LINE the count prints 0")
    expect(brief).toContain("- [MISSING] dod T3: MISSING-LINE no test covers the flag")
    expect(brief).not.toContain("PASS-LINE")
    expect(brief).not.toContain("NOTE-LINE")
    // The two build parts come with it.
    expect(brief).toContain("## The build's For Verify")
  })

  test("a later round whose previous round passed holds no failed-lines part", async () => {
    const passed = VERIFY.replace("[FAIL]", "[PASS]")
      .replace("[MISSING]", "[PASS]")
      .replace("**Result:** fail", "**Result:** pass")
    const brief = await briefOf({ "agents/03-verify.md": passed }, {
      ...assignment,
      iteration: 2,
      after: { iteration: 1, head: "h1" },
    } as unknown as Assignment)
    expect(brief).not.toContain("the lines that did not pass")
  })
})
