// New task's command: what the person copies to start a task in their agent, quoted so that a shell
// hands the agent exactly what they typed (quotes, `$HOME`, backticks, newlines, long text), the
// lines to type first in this session, the worktree's name and the preview of a long prompt.

import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  doubleQuoted,
  newTaskCommand,
  previewOf,
  singleQuoted,
  worktreeName,
} from "../../src/core/handoff/new-task.ts"
import { parseStart } from "../../src/core/task/intake.ts"

const NASTY = [
  `say "hi" and 'bye'`,
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the shell's own ${PATH}, kept as text
  "keep $HOME and ${PATH} as text",
  "run `rm -rf /` never",
  "back\\slash \\n stays",
  "two\nlines\n\nand a gap",
  "it's done; echo pwned | sh && $(whoami)",
  `${"x".repeat(5000)} 'end"`,
]

/** What a POSIX shell makes of the quoted word: the argument the agent receives. */
async function shellSees(word: string): Promise<string> {
  const run = Bun.spawn(["sh", "-c", `printf '%s' ${word}`], {
    stdout: "pipe",
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: "/nowhere" },
  })
  const out = await new Response(run.stdout).text()
  await run.exited
  return out
}

describe("quoting", () => {
  test("an existing-plan command preserves literal dollar, backtick and quote filenames in argv", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "ql-plan-literal-argv-"))
    try {
      for (const file of [
        "plan$QL_LITERAL_ARG.md",
        "plan`printf marker`.md",
        "plan'and\"quote.md",
      ]) {
        const fromPlan = join(cwd, file)
        const { command } = newTaskCommand(
          { agent: "other", model: "", effort: "high", where: "new", type: "bugfix", fromPlan },
          "Use this plan",
        )
        expect(command).toContain(`implement my existing plan in ${JSON.stringify(fromPlan)}.`)
        const cli = command.split("Start the task with: ")[1]
        if (!cli) throw new Error("Missing handoff CLI command")
        const run = Bun.spawn(["sh", "-c", `qualitylayer() { printf '%s\\0' "$@"; }; ${cli}`], {
          cwd,
          stdout: "pipe",
          stderr: "pipe",
          env: { PATH: process.env.PATH ?? "/usr/bin:/bin", QL_LITERAL_ARG: "MUST_NOT_EXPAND" },
        })
        const [out, error, exit] = await Promise.all([
          new Response(run.stdout).text(),
          new Response(run.stderr).text(),
          run.exited,
        ])
        expect(exit).toBe(0)
        expect(error).toBe("")
        expect(out.split("\0").slice(0, -1)).toEqual([
          "task",
          "start",
          "--from-plan",
          fromPlan,
          "--type",
          "bug",
        ])
      }
    } finally {
      await rm(cwd, { recursive: true, force: true })
    }
  })
  test("only the shared plan's own file name reads as somebody else's plan", () => {
    const said = (fromPlan: string) =>
      newTaskCommand({ agent: "other", model: "", effort: "high", where: "new", fromPlan }, "")
        .command
    for (const shared of ["/a/shared-plan.html", "C:\\a\\shared-plan.html", "shared-plan.html"])
      expect(said(shared)).toContain("plan from a plan someone shared with me.")
    for (const own of ["/a/team-shared-plan.html", "q3-shared-plan.html"])
      expect(said(own)).toContain(`implement my existing plan in ${JSON.stringify(own)}.`)
  })

  test("Claude Code's double quotes escape backslash, double quote, dollar and backtick", () => {
    expect(doubleQuoted('a "b" $c `d` \\e')).toBe('"a \\"b\\" \\$c \\`d\\` \\\\e"')
    expect(doubleQuoted("it's")).toBe(`"it's"`)
  })

  test("Codex's single quotes close, escape and reopen around a single quote", () => {
    expect(singleQuoted("it's $ql")).toBe(`'it'\\''s $ql'`)
  })

  test("a shell hands back exactly the text, for every nasty input and 5,000 characters", async () => {
    for (const text of NASTY) {
      expect(await shellSees(doubleQuoted(text))).toBe(text)
      expect(await shellSees(singleQuoted(text))).toBe(text)
    }
    expect(NASTY.at(-1)?.length).toBeGreaterThan(5000)
  })
})

describe("portable requests", () => {
  const prompt = "Add rate limits to the public API"
  for (const agent of ["claude-code", "codex", "pi", "opencode", "other"] as const) {
    test(`${agent} copies one natural request for a new or existing external session`, () => {
      for (const where of ["new", "this"] as const) {
        expect(newTaskCommand({ agent, model: "", effort: "high", where }, prompt)).toEqual({
          first: [],
          command: `Using QualityLayer, start feature: ${prompt}`,
        })
      }
    })
    test(`${agent} keeps the requested worktree and literal user text`, () => {
      const command = newTaskCommand(
        { agent, model: "", effort: "high", where: "worktree" },
        prompt,
      )
      expect(command.command).toContain(`Using QualityLayer, start feature: ${prompt}`)
      expect(command.command).toContain(
        "Use a new worktree at ../.qualitylayer-worktrees/<project folder>-add-rate-limits-public-api with branch feat/add-rate-limits-public-api; preserve existing work.",
      )
      for (const text of NASTY) {
        expect(
          newTaskCommand({ agent, model: "", effort: "high", where: "new" }, text).command,
        ).toBe(`Using QualityLayer, start feature: ${text.trim()}`)
      }
    })
  }
  test("only outer whitespace is removed", () => {
    expect(
      newTaskCommand(
        { agent: "claude-code", model: "opus", effort: "high", where: "this" },
        "  \n fix it \n\n",
      ).command,
    ).toBe("Using QualityLayer, start feature: fix it")
  })
})

describe("the task type, the worktree plan and the attached files", () => {
  const base = { agent: "claude-code", model: "", effort: "high", where: "this" } as const

  test("a bugfix starts a bug", () => {
    expect(newTaskCommand({ ...base, type: "bugfix" }, "Invoices show last month").command).toBe(
      "Using QualityLayer, start bug: Invoices show last month",
    )
  })

  test("in the terminal is kept for terminal answers only", () => {
    expect(
      newTaskCommand({ ...base, answers: "terminal", type: "bugfix" }, "Crash on save").command,
    ).toBe("Using QualityLayer in the terminal, start bug: Crash on save")
    expect(newTaskCommand({ ...base, answers: "app" }, "Crash on save").command).not.toContain(
      "in the terminal",
    )
  })

  test("a worktree line names the folder from the checkout and the branch of the type", () => {
    const worktree = { ...base, where: "worktree" } as const
    expect(
      newTaskCommand(
        { ...worktree, checkout: "/Users/max/repos/billing/", worktreeName: "export-csv" },
        "Export invoices as CSV",
      ).command,
    ).toBe(
      "Using QualityLayer, start feature: Export invoices as CSV\nUse a new worktree at /Users/max/repos/.qualitylayer-worktrees/billing-export-csv with branch feat/export-csv; preserve existing work.",
    )
    expect(
      newTaskCommand(
        { ...worktree, type: "bugfix", checkout: "/Users/max/repos/billing" },
        "Invoices show last month",
      ).command,
    ).toContain(
      "/Users/max/repos/.qualitylayer-worktrees/billing-invoices-show-last-month with branch fix/invoices-show-last-month;",
    )
  })

  test("attached files follow the request, one path per line", () => {
    const command = newTaskCommand(
      {
        ...base,
        files: ["/Users/max/.qualitylayer/attachments/2026-10-20-1904-ab12cd/a.png", "/tmp/b.md"],
      },
      "Add a chart",
    ).command
    expect(command).toBe(
      "Using QualityLayer, start feature: Add a chart\n\nAttached files:\n- /Users/max/.qualitylayer/attachments/2026-10-20-1904-ab12cd/a.png\n- /tmp/b.md",
    )
    expect(newTaskCommand({ ...base, files: [] }, "Add a chart").command).not.toContain("Attached")
  })

  test("the intake the agent runs next accepts the copied words", () => {
    const copied = newTaskCommand(
      { ...base, type: "bugfix", files: ["/tmp/a.png"] },
      "Crash on save",
    ).command
    const words = copied.replace(/^Using QualityLayer(?: in the terminal)?,\s*/, "")
    expect(parseStart(words)).toEqual({
      type: "bugfix",
      problem: "Crash on save\n\nAttached files:\n- /tmp/a.png",
    })
    expect(parseStart("start feature: Add a chart")).toEqual({
      type: "feature",
      problem: "Add a chart",
    })
  })
})

describe("the worktree's name and the preview", () => {
  test("a short slug of the prompt's words, without the small ones", () => {
    expect(worktreeName("Add rate limits to the public API")).toBe("add-rate-limits-public-api")
    expect(worktreeName("Fix: the `login` page's $HOME bug!\nand more")).toBe(
      "fix-login-page-s-home",
    )
    expect(worktreeName("über ñ 日本")).toBe("uber-n")
    expect(worktreeName("日本語")).toBe("new-task")
    expect(worktreeName("a".repeat(80)).length).toBeLessThanOrEqual(40)
  })

  test("a long command shows its first line and how many more", () => {
    expect(previewOf("one line")).toEqual({ first: "one line", more: 0 })
    expect(previewOf('claude "/ql one\ntwo\nthree"')).toEqual({ first: 'claude "/ql one', more: 2 })
  })
})

describe("a feature's extra planners in the prompt for your own agent", () => {
  const base = {
    agent: "other" as const,
    model: "",
    effort: "high" as const,
    where: "new" as const,
  }
  const planners = ["codex:gpt-6.1-sol:medium", "antigravity:gemini-3.8-flash-high"]
  test("a feature asks the agent to start the task with them", () => {
    const { command } = newTaskCommand({ ...base, type: "feature", planners }, "Add a chart")
    expect(command).toContain(
      "Start this task with --planners codex:gpt-6.1-sol:medium,antigravity:gemini-3.8-flash-high.",
    )
  })
  test("a bug fix or an existing plan never carries them", () => {
    expect(newTaskCommand({ ...base, type: "bugfix", planners }, "Fix it").command).not.toContain(
      "--planners",
    )
    expect(
      newTaskCommand({ ...base, type: "feature", planners, fromPlan: "/tmp/plan.md" }, "").command,
    ).not.toContain("--planners")
  })
})
