import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { smallProblems } from "./page-fixtures.ts"

export function releaseTaskFixture(input: {
  kind: "feature" | "bugfix"
  fixture?: string
  problem?: string
}) {
  if (input.fixture === "backend" || input.fixture === "migration" || input.fixture === "review") {
    return {
      fixture: input.fixture,
      problem: input.problem ?? smallProblems[input.fixture],
      bugfixOracle: false,
    }
  }
  if (input.fixture === "bug")
    input = { kind: "bugfix", ...(input.problem ? { problem: input.problem } : {}) }
  if (input.fixture && !["ui", "wiring"].includes(input.fixture))
    throw new Error(`Unknown --fixture ${input.fixture}`)
  if (input.kind === "bugfix" && input.fixture && !input.problem)
    throw new Error("A custom Bugfix fixture needs --problem describing its existing defect")
  const fixture =
    input.fixture === "ui"
      ? "reference-ui"
      : input.fixture === "wiring"
        ? "reference-wiring"
        : input.kind === "bugfix"
          ? "reference-bugfix"
          : "reference-task"
  const problem =
    input.problem ??
    (fixture === "reference-ui"
      ? "add a filter bar above the task list with All, Open and Done, each showing its count, that filters the list without a page reload, with tests"
      : fixture === "reference-wiring"
        ? "add two flags to the wordcount command users run: --lines prints the number of lines and --chars the number of characters, and the usage message lists both, with tests"
        : fixture === "reference-bugfix"
          ? "the existing wordcount --lines command prints 3 for a file containing one\\ntwo\\n, although it has 2 lines. Fix line counting: an empty file prints 0, one unterminated line prints 1, a final newline ends its line without adding another, and internal blank lines still count. Add regression tests and preserve word-count mode"
          : "add a --lines flag to the wordcount CLI that prints the number of lines instead of words, with tests")
  return { fixture, problem, bugfixOracle: fixture === "reference-bugfix" && !input.problem }
}

/** Independent process checks remain outside the project the workflow agent can edit. */
export function lineCountOracle(repo: string, callerEnv: Record<string, string>) {
  // A person's terminal sets no FORCE_COLOR; inherited from Claude Code it colours every number.
  const { FORCE_COLOR: _, ...env } = callerEnv
  const root = mkdtempSync(join(tmpdir(), "ql-line-oracle-"))
  try {
    const cases = [
      { name: "empty", text: "", lines: true, expected: "0" },
      { name: "one", text: "one", lines: true, expected: "1" },
      { name: "trailing newline", text: "one\ntwo\n", lines: true, expected: "2" },
      { name: "no trailing newline", text: "one\ntwo", lines: true, expected: "2" },
      { name: "blank line", text: "one\n\ntwo\n", lines: true, expected: "3" },
      { name: "words", text: "one two\n", lines: false, expected: "2" },
    ].map((item, index) => {
      const file = join(root, `${index}.txt`)
      writeFileSync(file, item.text)
      const result = spawnSync(
        process.execPath,
        [join(repo, "src", "cli.ts"), ...(item.lines ? ["--lines"] : []), file],
        { cwd: repo, env, encoding: "utf8", timeout: 5000, maxBuffer: 64 * 1024 },
      )
      const actual = result.stdout?.trim() ?? ""
      return {
        name: item.name,
        expected: item.expected,
        actual,
        exit: result.status,
        ok: !result.error && result.status === 0 && actual === item.expected,
      }
    })
    return { ok: cases.every((item) => item.ok), cases }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

export function reproducedLineBug(result: ReturnType<typeof lineCountOracle>): boolean {
  return (
    result.cases.some(
      (item) => item.name === "trailing newline" && item.exit === 0 && item.actual === "3",
    ) && result.cases.some((item) => item.name === "words" && item.ok)
  )
}
