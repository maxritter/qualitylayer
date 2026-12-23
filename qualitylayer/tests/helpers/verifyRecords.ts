// A task in Verify, judged and passed, whose records hold everything the walkthrough of its change
// draws from: cards of two slices whose proof order places each Done means step, three points (one
// only the person can confirm, attested), build notes with decisions per slice, a Plan with its
// out-of-scope line, a passing round of Verify, and the agent's sections of `03-verify.md`. The
// committed change (`walkChanges`) holds the slices' files and one file another session committed.

import { join } from "node:path"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { tagChanges } from "../../src/core/review/by-task.ts"
import { ensureDraftDescription } from "../../src/core/ship/closing-record.ts"
import { parseCards } from "./cardFiles.ts"
import { replaceBody, TASK_CARDS, TASK_PLAN } from "./taskDocs.ts"
import { type TaskWorld, taskWorld } from "./taskRecords.ts"

/** Two slices; step A1 can first run after slice 1, A2 and the person's A3 after slice 2. */
export const WALK_CARDS = TASK_CARDS.replace(
  "- **Files:** `src/main.ts`\n- **Trivial:**",
  "- **Files:** `src/help.ts`\n- **Trivial:**",
).replace("- A2 · after slice 2", "- A2 · after slice 2\n- A3 · after slice 2")

/** The Plan with three Done means points, the third only the person can judge. */
export const WALK_PLAN = TASK_PLAN.replace(
  /(### 2\. An unknown flag still fails\.)[\s\S]*?(?=## Scope)/,
  `### 2. The help text names the flag.

\`app --help\` lists --version.

| Step | Action | Expected |
|---|---|---|
| A2 | Run the built binary with \`--help\` | the flag is listed |

### 3. The release notes read well.

The wording of the release notes is clear to a user.

| Step | Action | Expected |
|---|---|---|
| A3 | Read the release notes | the wording is clear to a user |

`,
).replace(
  "- No per-subcommand version output.",
  "- No per-subcommand version output.\n- No `-V` alias.",
)

const NOTES = [
  "- T2 (tactical): The flag is matched before any subcommand.",
  "- T3 (tactical): The usage line sits under Flags.",
  "- Plan (amended): One more line in the help text, which no card covered.",
].join("\n")

const VERIFY = [
  "### Iteration 1",
  "",
  "**Judge:** fresh helper",
  "",
  "- [PASS] check: `bun test` — all green",
  "- [PASS] acceptance A1: the flag printed the version and exited 0 — `evidence/it1-version.txt`",
  "- [PASS] acceptance A2: the help lists the flag — `evidence/it1-help.png`",
  "- [USER] acceptance A3: only the author can judge the wording",
  "- [PASS] review: no secrets, no swallowed errors; docs: no doc impact",
  "",
  "**Result:** pass",
  "",
].join("\n")

/** The sections the agent writes in the people's file, by heading. */
export const WALK_AGENT: Record<string, string> = {
  Why: "The CLI could not say which build runs, so users could not report one.",
}

/** The line the agent adds under QualityLayer's own Code line: where to start reading. */
export const WALK_START =
  "Start with `src/main.ts`, where the flag is matched before any subcommand."

/** The Verify file as QualityLayer creates it, with the agent's sections written over the guidance. */
export async function writeAgentVerify(w: TaskWorld, extra = ""): Promise<string> {
  await ensureDraftDescription(w.ctx, w.task)
  await w.refresh()
  let text = await w.read("03-verify.md")
  for (const [heading, body] of Object.entries(WALK_AGENT))
    text = text.replace(
      new RegExp(`<!-- optional section "${heading}"[^\\n]*-->`),
      () => `## ${heading}\n\n${body}`,
    )
  text = text.replace("<!-- /ql:code -->", `<!-- /ql:code -->\n\n${WALK_START}`)
  text += extra
  await w.ctx.fs.writeFile(w.path("03-verify.md"), text)
  return text
}

/** A task in Verify, judged and passed, whose records hold everything the walkthrough draws from. */
export async function walkWorld(): Promise<TaskWorld> {
  const w = await taskWorld({ at: "yours", cards: WALK_CARDS })
  await w.ctx.fs.writeFile(w.path("01-plan.md"), replaceBody(await w.read("01-plan.md"), WALK_PLAN))
  await w.ctx.fs.writeFile(
    w.path("agents/02-implement.md"),
    appendToSection(await w.read("agents/02-implement.md"), "Notes", NOTES),
  )
  await w.ctx.fs.writeFile(
    w.path("agents/03-verify.md"),
    appendToSection(await w.read("agents/03-verify.md"), "Verification", VERIFY),
  )
  await w.ctx.fs.writeFile(
    join(w.task.runtimeDir, "attestations.json"),
    JSON.stringify([
      { item: "done:3", text: "Read them twice.", by: "you", at: 1_758_000_100_000 },
    ]),
  )
  return w
}

const file = (path: string, additions: number, deletions: number, status = "M") => ({
  path,
  status,
  additions,
  deletions,
})

/** The committed change: four files of the two slices and one another session committed. */
export const walkChanges = () =>
  tagChanges({
    files: [
      file("scripts/build.ts", 1, 0),
      file("src/version.ts", 5, 0, "A"),
      file("src/main.ts", 3, 1),
      file("src/help.ts", 4, 0, "A"),
      file("notes/other.txt", 2, 2),
    ],
    outline: parseCards(WALK_CARDS),
    commits: [{ short: "abc1234", paths: ["notes/other.txt"], tasks: [] }],
    deviations: [],
    fixed: new Set(),
  })
