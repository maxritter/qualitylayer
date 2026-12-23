import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { agentFileOf, NAMES } from "../../src/core/docs/names.ts"
import { EvalDocuments } from "./eval-documents.ts"
import { type Check, evalProblems } from "./eval-shape.ts"
import { judge, type Report } from "./evals.ts"

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A kept run of a task with the smallest document of each step, and the agents' file of each. */
function kept() {
  const root = mkdtempSync(join(tmpdir(), "ql-eval-documents-"))
  roots.push(root)
  const report: Report = {
    ok: true,
    reason: "fixture",
    repo: join(root, "repo"),
    state: join(root, "state"),
    slug: "fixture",
    stage: "shipped",
  }
  const dir = join(report.repo, "docs/plans", report.slug)
  const runtime = join(report.state, "projects/p/tasks", report.slug)
  const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  const doc = (name: string, text: string) => write(join(dir, name), text)
  doc(
    NAMES.plan,
    "---\nlayout: three\ntype: feature\n---\n# Plan\n\n## Summary\nAdd --lines.\n\n**Trust boundary:** files\n\n## Done means\n\nRuns as: a fixture\n\n### 1. Lines print.\n\n| Step | Action | Expected |\n|---|---|---|\n| A1 | Run it | prints 3 |\n\n## Approach\n\n**Chosen:** count lines.\n\n## Decided with you\n<!-- ql:decided-by-you -->\n<!-- /ql:decided-by-you -->\n",
  )
  doc(
    agentFileOf("plan"),
    "# For agents: Count lines\n\n## Your request\n> Count lines\n\n## Checks\n\n**Project checks:** `bun test`\n",
  )
  doc(
    NAMES.implement,
    "# Implement\n\n## Summary\n<!-- ql:summary -->\n1 of 1 slices done.\n<!-- /ql:summary -->\n",
  )
  doc(
    agentFileOf("implement"),
    "# For agents: Implement\n\n## Task cards\n\n### Slice 1: Count lines\n\n- [x] T1 Count lines\n\n#### T1\n- **Objective:** Count.\n\n## Notes\n- T1 (tactical): Counted.\n\n## Checks\n- T1 · tests · `bun test` · exit 0\n",
  )
  doc(
    NAMES.verify,
    "# Count lines\n\n## Why\nCounting lines is possible.\n\n## Checks\n<!-- ql:stages -->\n1. Checks and security · done\n<!-- /ql:stages -->\n",
  )
  doc(
    agentFileOf("verify"),
    "# For agents: Verify\n\n## Security\n### Security\n**Result:** done\n\n## Verification\n### Iteration 1\n**Judge:** fresh helper\n[PASS] done 1: count lines — recorded check\n**Result:** pass\n",
  )
  write(join(runtime, "ship.json"), '{"status":"shipped"}')
  return { report, dir, runtime, doc, write }
}

async function checks(file: string): Promise<Check[]> {
  return ((await Bun.file(join(import.meta.dir, "../evals", file)).json()) as { checks: Check[] })
    .checks
}

describe("canonical kept-run evaluation", () => {
  test("qualification does not accept legacy tasks as current step evidence", () => {
    const { report, dir, doc } = kept()
    for (const name of Object.values(NAMES)) rmSync(join(dir, name), { force: true })
    doc("01-discuss.md", "---\nlayout: two-file\ntype: feature\n---\n# Original Discuss\n")
    doc("03-plan.md", "# Original benchmark Plan\n\n## Summary\nBASELINE PLAN\n")
    doc("agents/03-plan.md", "# Original benchmark Plan context\n\nBASELINE CONTEXT\n")
    expect(() => new EvalDocuments().task(report)).toThrow("layout: three")
    expect(() => new EvalDocuments().read({ target: "plan" }, report)).toThrow("layout: three")
  })
  test("handback eval requires its one preserved Plan document", async () => {
    const { report, dir } = kept()
    report.stage = "handed back"
    const handback = (await checks("plan.json")).filter((check) => check.run === "handback")
    expect(handback.find((check) => check.target === "plan" && check.count === 1)).toBeDefined()
    for (const check of handback) expect(await judge(check, report)).toBeNull()
    rmSync(join(dir, NAMES.plan))
    const document = handback.find((check) => check.target === "plan")
    if (!document) throw new Error("missing handback document check")
    expect(await judge(document, report)).not.toBeNull()
  })

  test("every step names its own document, and the agents' file is read with it", () => {
    const { report } = kept()
    const documents = new EvalDocuments()
    const only = (target: Check["target"]) => documents.read({ target }, report).texts
    expect(only("plan")[0]).toContain("# Plan")
    // The people's file and the agents' file are one document.
    expect(only("plan")[0]).toContain("## Your request")
    expect(only("implement")[0]).toContain("# Implement")
    expect(only("implement")[0]).toContain("## Task cards")
    expect(only("verify")[0]).toContain("## Why")
    expect(only("verify")[0]).toContain("**Judge:** fresh helper")
  })

  test("a section is found in the people's file or the agents' file, and a human summary cannot stand in for a missing one", async () => {
    const { report, dir, doc } = kept()
    // Checks is in the agents' file of Implement, Summary in the people's file.
    expect(
      await judge({ target: "implement", section: "Checks", mustMatch: "exit 0" }, report),
    ).toBeNull()
    expect(
      await judge({ target: "implement", section: "Summary", mustMatch: "slices done" }, report),
    ).toBeNull()
    rmSync(join(dir, agentFileOf("verify")))
    doc("verify-summary.md", "## Verification\n[PASS]\n")
    doc("verify.md", "## Verification\n[PASS]\n")
    expect(
      await judge({ target: "verify", section: "Verification", mustMatch: "PASS" }, report),
    ).toContain("missing section Verification")
  })

  test("a heading in both files of a step is ambiguous, and a step without an agents' file reads its people's file alone", async () => {
    const { report, doc } = kept()
    doc(agentFileOf("implement"), "# For agents\n\n## Summary\nAgain.\n")
    expect(await judge({ target: "implement", section: "Summary" }, report)).toContain(
      "duplicate section Summary",
    )
    rmSync(join(report.repo, "docs/plans", report.slug, agentFileOf("implement")))
    expect(
      await judge({ target: "implement", section: "Summary", mustMatch: "slices done" }, report),
    ).toBeNull()
    expect(await judge({ target: "implement", section: "Checks" }, report)).toContain(
      "missing section Checks",
    )
    // Both files are one document for a count: the agents' file alone is no document.
    rmSync(join(report.repo, "docs/plans", report.slug, NAMES.implement))
    doc(agentFileOf("implement"), "# For agents\n")
    expect(await judge({ target: "implement", count: 0 }, report)).toBeNull()
    expect(await judge({ target: "implement" }, report)).toContain("missing")
  })

  test("missing required sections fail positive and negative-only checks, including literal files", async () => {
    const { report, doc, write } = kept()
    doc(
      agentFileOf("plan"),
      "# For agents\n````markdown\n## Questions for helpers\nHow does input work?\n```\n````\n",
    )
    const check: Check = {
      target: "plan",
      section: "Questions for helpers",
      mustNotMatch: "recommend",
    }
    expect(await judge(check, report)).toContain("missing section Questions for helpers")
    write(join(report.repo, "README.md"), "# Readme\n")
    expect(
      await judge({ file: "README.md", section: "Testing", mustNotMatch: "obsolete" }, report),
    ).toContain("missing section Testing")
  })

  test("a folder is checked once to be a task but its evidence is reread for each assertion", async () => {
    const { report, dir, doc } = kept()
    const documents = new EvalDocuments()
    expect(
      await judge({ target: "implement", mustMatch: "Task cards" }, report, documents),
    ).toBeNull()
    doc(NAMES.plan, "# Changed, no layout\n")
    doc(agentFileOf("implement"), "# Changed\n")
    expect(
      await judge({ target: "implement", mustMatch: "Task cards" }, report, documents),
    ).toContain("does not match")
    rmSync(join(dir, NAMES.plan))
    expect(await judge({ target: "implement" }, report, documents)).toBeNull()
  })

  test("a folder whose Plan document does not record layout: three is not a task", async () => {
    const { report, doc, dir } = kept()
    doc(NAMES.plan, "---\ntype: feature\n---\n# Plan\n")
    expect(await judge({ target: "plan" }, report)).toContain("is not a task")
    doc(NAMES.plan, "---\nlayout: two-file\n---\n# Plan\n")
    expect(await judge({ target: "plan" }, report)).toContain("is not a task")
    // An earlier task: its identity is a Discuss document, and it has no Plan of this layout.
    rmSync(join(dir, NAMES.plan))
    doc("01-discuss.md", "---\nlayout: two-file\n---\n# Discuss\n")
    expect(await judge({ target: "verify" }, report)).toContain("is not a task")
  })

  test("duplicate required headings fail instead of selecting whichever evidence comes first", async () => {
    const { report, doc } = kept()
    doc(
      agentFileOf("implement"),
      "# For agents\n\n## Task cards\nOne truth.\n\n## Other\nOther content.\n\n## Task cards\nContradictory truth.\n",
    )
    expect(
      await judge(
        { target: "implement", section: "Task cards", mustNotMatch: "forbidden" },
        report,
      ),
    ).toContain("duplicate section Task cards")
  })

  test("canonical artifact counts and every artifact's content are checked", async () => {
    const { report, doc } = kept()
    doc("artifacts/counter.html", "<html>All Open Done</html>")
    expect(await judge({ target: "artifacts", count: 1, mustMatch: "Open" }, report)).toBeNull()
    doc("artifacts/extra.html", "<html>wrong surface</html>")
    expect(await judge({ target: "artifacts", count: 1 }, report)).toContain("2 files, expected 1")
    expect(await judge({ target: "artifacts", mustMatch: "Open" }, report)).toContain(
      "does not match",
    )
  })

  test("the Plan's page is one document, a file or a folder of its own, never another artifact", async () => {
    const { report, dir, doc } = kept()
    doc("artifacts/counter.html", "<html>All Open Done</html>")
    expect(await judge({ target: "plan-page" }, report)).toContain("plan-page: missing")
    const drawn: Check = { target: "plan-page", count: 1, mustMatch: "data-ql-proof" }
    doc("artifacts/page-plan.html", "<section data-ql-proof></section>")
    expect(await judge(drawn, report)).toBeNull()
    rmSync(join(dir, "artifacts/page-plan.html"))
    doc("artifacts/page-plan/index.html", "<section data-ql-proof></section>")
    expect(await judge(drawn, report)).toBeNull()
  })

  test("a canonical absence check inspects the research helpers' reports", async () => {
    const { report, doc } = kept()
    expect(await judge({ target: "research", count: 0 }, report)).toBeNull()
    expect(await judge({ target: "research" }, report)).toContain("research: missing")
    doc("research/r1.md", "# Report\n\n## Findings\n### 1. Input is read once\n")
    expect(await judge({ target: "research", count: 0 }, report)).toContain("1 files, expected 0")
    expect(
      await judge({ target: "research", section: "Findings", mustMatch: "^### 1\\." }, report),
    ).toBeNull()
  })

  test("literal repository, runtime and isolated command targets retain their behavior", async () => {
    const { report, write } = kept()
    write(join(report.repo, "README.md"), "## Testing\nbun test\n")
    expect(
      await judge({ file: "README.md", section: "Testing", mustMatch: "bun test" }, report),
    ).toBeNull()
    expect(
      await judge(
        { file: "{state}/projects/*/tasks/{slug}/ship.json", mustMatch: '"shipped"' },
        report,
      ),
    ).toBeNull()
    expect(
      await judge(
        {
          command: [process.execPath, "-e", "console.log(process.env.HOME)"],
          exitCode: 0,
          mustMatch: "eval-home\\s*$",
        },
        report,
      ),
    ).toBeNull()
  })

  test("the actual kept-report CLI judges a kept run and its Verify description without an actor", async () => {
    const { report, write, doc } = kept()
    const path = join(report.state, "report.json")
    const run = (phase: string, kept: Report) => {
      write(path, JSON.stringify(kept))
      return Bun.spawnSync(
        [
          process.execPath,
          join(import.meta.dir, "evals.ts"),
          "--only",
          phase,
          "--spec-report",
          path,
        ],
        {
          env: {
            ...process.env,
            HOME: join(report.state, "home"),
            QUALITYLAYER_HOME: report.state,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      )
    }
    expect(run("stale-review", { ...report, staleApprovalRejected: true }).exitCode).toBe(0)
    expect(run("stale-review", { ...report, staleApprovalRejected: false }).exitCode).toBe(1)
    doc(NAMES.verify, "# Count lines\n\n## What changed\nCount lines.\n")
    const failed = run("ship", report)
    expect(failed.exitCode).toBe(1)
    expect(failed.stdout.toString()).toContain("does not match")
  })

  test("shape validation refuses unknown roles, folder layouts and conflicting evidence sources", () => {
    const malformed = [
      { target: "build" },
      { target: "discuss" },
      { target: "outline" },
      { target: "review" },
      { target: "diagnosis" },
      { target: "verifyLog" },
      { target: { plan: "plan" } },
      { target: "plan", layouts: ["three"] },
      { target: "plan", file: "01-plan.md" },
      { target: "artifacts", count: -1 },
      { target: "research", count: 0, mustNotMatch: "anything" },
      { command: ["bun"], section: "Testing" },
      { target: "plan", section: { three: "Summary" } },
      { target: "plan", mustMatch: { three: "line" } },
      null,
    ]
    for (const check of malformed)
      expect(
        evalProblems({ phase: "test", run: "spec", about: "fixture", checks: [check] }),
      ).not.toEqual([])
  })
})

describe("the eval files and the schemas", () => {
  /** The schemas whose sections a step's two files hold (a bug and an adopted Plan have their own). */
  const SCHEMAS: Record<string, string[]> = {
    plan: ["plan", "plan-bugfix", "plan-adopted"],
    implement: ["implement"],
    verify: ["verify"],
    research: ["research"],
  }
  const headings = async (role: string): Promise<Set<string>> => {
    const names = new Set<string>()
    for (const schema of SCHEMAS[role] ?? []) {
      const file = join(import.meta.dir, "../../src/workflow/schemas", `${schema}.json`)
      for (const section of ((await Bun.file(file).json()) as { sections: { heading: string }[] })
        .sections)
        names.add(section.heading)
    }
    return names
  }

  test("every section an eval names is a section of its step's schemas", async () => {
    const dir = join(import.meta.dir, "../evals")
    const wrong: string[] = []
    for await (const file of new Bun.Glob("*.json").scan({ cwd: dir })) {
      const { checks } = (await Bun.file(join(dir, file)).json()) as { checks: Check[] }
      for (const check of checks) {
        if (check.target === undefined || check.section === undefined) continue
        if (!(await headings(check.target)).has(check.section))
          wrong.push(`${file}: ${check.target} has no section "${check.section}"`)
      }
    }
    expect(wrong).toEqual([])
  })
})
