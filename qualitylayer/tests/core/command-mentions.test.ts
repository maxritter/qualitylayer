// Every `qualitylayer <command> [<sub>] [--flag]` an agent or a person reads names something the CLI
// has: skills, phase texts, schemas, CLI replies, hooks, agent templates and the docs' command
// reference. On 11 Nov the sweep found `plan validate`, `questions ask`, `gate wait`, `need wait` and
// `need resolved --asked` still taught after the three-step verbs landed.

import { afterAll, expect, spyOn, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { commands, run } from "../../src/main.ts"
import { admitted } from "../helpers/admission.ts"
import { findProblems, type Grammar, grammar, problem, ROOT } from "../helpers/command-mentions.ts"
import { memCtx } from "../helpers/memCtx.ts"

const printed: string[] = []
const log = spyOn(console, "log").mockImplementation((...parts: unknown[]) => {
  printed.push(parts.join(" "))
})
afterAll(() => log.mockRestore())

async function cliGrammar(): Promise<Grammar> {
  printed.length = 0
  await run(["help", "all"], admitted(memCtx().ctx))
  return grammar(printed.join("\n"), Object.keys(commands))
}

test("every command, subcommand and flag a text names exists in the CLI", async () => {
  expect(findProblems(await cliGrammar())).toEqual([])
})

test("the check catches a removed verb, an unknown command and a flag nobody parses", async () => {
  const g = await cliGrammar()
  expect(problem(g, "review wait")).toContain('no subcommand "wait"')
  expect(problem(g, "next done")).toContain('no subcommand "done"')
  expect(problem(g, "research fold")).toContain("unknown command")
  expect(problem(g, 'need resolved T1 --asked "yes"')).toContain("--asked")
  for (const good of [
    "verify keep-red",
    'build done --defer "why"',
    "gate open plan",
    "next",
    "question poll",
  ])
    expect(problem(g, good)).toBeNull()
})

// The three steps are Plan, Implement and Verify; the integrations login and the depth/level
// setting are gone. A skill or a phase text that still names them teaches a workflow that is gone.
test("skills and phase texts name no removed step, verb or feature", () => {
  const gone =
    /\b(Discuss|Outline|next (?:done|judge|rerun|round|keep|handback|abandon|outline-early)|review wait|research fold|integrations (?:login|logout|read)|Atlassian token|GrokBot|watchRefusal|depth=|level=)\b/
  const files = [
    ...readdirSync(join(ROOT, "src/skills")).map((skill) =>
      join(ROOT, "src/skills", skill, "SKILL.md"),
    ),
    ...readdirSync(join(ROOT, "src/workflow/phases")).map((f) =>
      join(ROOT, "src/workflow/phases", f),
    ),
  ]
  const found: string[] = []
  for (const file of files)
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, index) => {
        const hit = line.match(gone)
        if (hit) found.push(`${file.slice(ROOT.length + 1)}:${index + 1}: ${hit[0]}`)
      })
  expect(found).toEqual([])
})
