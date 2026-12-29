// Literal-markdown fixtures the tests and the scripted agent write: the feature's and the bug's cards
// (`agents/02-implement.md`), cards of several or many slices, and a judge's iteration. They are
// valid against the embedded schemas; tests derive broken variants by string replacement. The
// other task documents are in taskDocs.ts, whose Plan's agents' file holds the contract the first
// card names.

import { PLAN_CONTRACT } from "./taskDocs.ts"

const MODULES = `## Modules

| Concept | Lives in | Reuses | Deletion test |
|---|---|---|---|
| The version constant | the build define list | the existing define for the build date | Deleting it would copy the version into every caller |

`

/** The *Proof order* of the Plan's two steps: A1 after the first slice, A2 after the last. */
const proofOrder = (slices: number): string =>
  `## Proof order\n\n- A1 · after slice 1\n- A2 · after slice ${Math.max(1, slices)}\n`

/** The file a task of `largeCards` names: `src/slice-<n>/t<id>-<f>.ts`. */
export const largeTaskFile = (slice: number, task: number, file: number) =>
  `src/slice-${slice}/t${task}-${file}.ts`

/**
 * The cards of a large build, every task ticked: `slices` slices of `tasks` tasks each, with
 * ids T1… across the whole file, and every task naming `files` files of its own (`largeTaskFile`).
 */
export function largeCards(slices: number, tasks: number, files = 3): string {
  const head = ["# For agents: a large build\n", "## Task cards\n"]
  const body: string[] = []
  const cards: string[] = []
  for (let n = 1; n <= slices; n++) {
    const boxes: string[] = []
    const named: string[] = []
    for (let k = 1; k <= tasks; k++) {
      const id = (n - 1) * tasks + k
      const own = Array.from({ length: files }, (_, f) => largeTaskFile(n, id, f + 1))
      named.push(...own)
      boxes.push(`- [x] T${id} Build part ${k} of slice ${n}`)
      cards.push(
        [
          `#### T${id}`,
          `- **Objective:** Add part ${k} of slice ${n}.`,
          ...(id === 1
            ? [
                `- **Design:** "${PLAN_CONTRACT}", "The build passes the version in as a define", "One constant, one branch in the dispatch"`,
              ]
            : []),
          `- **Files:** ${own.map((file) => `\`${file}\``).join(", ")}`,
          "- **Trivial:** `tests/cli.test.ts` already covers it.",
          "- **Done when:**",
          `  - part ${k} of slice ${n} works`,
          "  - verify: `bun test tests/cli.test.ts`",
          "",
        ].join("\n"),
      )
    }
    body.push(
      [
        `### Slice ${n}: Slice ${n} works`,
        "",
        `After this slice \`app --slice-${n}\` works.`,
        "",
        "```diff",
        ...named.map((file) => `+${file}  + slice ${n}`),
        "```",
        "",
        boxes.join("\n"),
        "",
        "**Validation:** automated: `bun test` · manual: none",
        "",
      ].join("\n"),
    )
  }
  return [
    ...head,
    ...body,
    ...cards,
    proofOrder(slices),
    MODULES,
    "## Notes\n",
    "## Checks\n",
  ].join("\n")
}

/** A judge's iteration for FIXTURE_CARDS (or the bug's), passing or failing. */
export function iterationBlock(
  n: number,
  pass: boolean,
  bugfix = false,
  picture = `it${n}-version.txt`,
): string {
  const bad = pass ? "[PASS]" : "[MISSING]"
  const lines = [
    `### Iteration ${n}`,
    "",
    "**Judge:** fresh helper",
    "",
    "- [PASS] check: `bun test` — all green",
    "- [PASS] dod T1: observed",
    `- ${bad} dod T2: ${pass ? "observed" : "the flag prints nothing"}`,
    "- [PASS] dod T3: observed",
    "- [PASS] acceptance A1: observed on the built binary",
    ...(bugfix ? [] : ["- [PASS] acceptance A2: unknown flag exits 1"]),
    "- [PASS] done 1: the flag printed the version and exited 0",
    "- [PASS] review: no secrets, no swallowed errors; docs: no doc impact",
    "",
    "**Pictures:**",
    "",
    `- \`evidence/${picture}\` — the flag on the built binary`,
    "",
    "**Try it:**",
    "",
    "1. Print the version: `app --version`",
    "2. Look for the number in package.json, and an exit code of 0",
    "",
    `**Result:** ${pass ? "pass" : "fail"}`,
    "",
  ]
  return lines.join("\n")
}
