// The three files of a demo task as QualityLayer keeps them: the short agreement the agent writes, and the two
// files QualityLayer writes from its records, in the words the server uses (`core/stop/step-files.ts`).

import { countedSlices, OWN_HEADINGS, OWN_PART, slicesOf } from "../../core/docs/slices.ts"
import { PROOF_MARKS } from "../../core/proof-words.ts"
import type { ProofRow } from "../../core/stop/types.ts"

export type Agreement = {
  title: string
  type: "feature" | "bugfix"
  summary: string
  /** The numbered sentences somebody can check. */
  done: readonly string[]
  out: readonly string[]
  decisions: readonly string[]
  decided: readonly (readonly [question: string, answer: string])[]
  reviews: string
  /** What crosses a trust boundary; none when absent. */
  boundary?: string
  checks: readonly string[]
}

export const bullets = (lines: readonly string[]): string =>
  lines.map((line) => `- ${line}`).join("\n")

const section = (heading: string, body: string): string =>
  body === "" ? "" : `## ${heading}\n\n${body}\n`

const own = (marker: string, text: string): string =>
  `<!-- ql:${marker} -->\n${text}\n<!-- /ql:${marker} -->`

const joined = (parts: readonly string[]): string =>
  `${parts.filter(Boolean).join("\n").trimEnd()}\n`

/** `01-plan.md`. */
export const agreementText = (plan: Agreement): string =>
  joined([
    `---\ntitle: ${plan.title}\ntype: ${plan.type}\nstage: plan\nlayout: three\n---\n`,
    `# ${plan.title}\n`,
    section("Summary", plan.summary),
    section("Done means", plan.done.map((point, at) => `${at + 1}. ${point}`).join("\n")),
    section("Out", bullets(plan.out)),
    section("Decisions", bullets(plan.decisions)),
    section(
      "Decided with you",
      own(
        "decided-by-you",
        bullets(plan.decided.map(([question, answer]) => `Plan · ${question} — ${answer}`)) ||
          "Nothing decided yet: your questions are open.",
      ),
    ),
    section("Reviews", own("reviews", plan.reviews)),
    section(
      "Checks",
      `**Trust boundary:** ${plan.boundary ?? "none"}\n\n**Project checks:** ${plan.checks.map((check) => `\`${check}\``).join(" · ")}`,
    ),
  ])

const OURS = "<!-- QualityLayer writes this file from its records. -->\n"

/** The slices a build is cut into, each with its tasks. */
export type DemoSlices = readonly (readonly [title: string, tasks: readonly string[]])[]

/** The agent's checklist with the first `done` tasks ticked; every task when absent. */
function checklist(slices: DemoSlices, done = Number.POSITIVE_INFINITY): string[] {
  let left = done
  return slices.map(([title, tasks], at) =>
    section(
      `${at + 1}. ${title}`,
      tasks.map((task) => `- [${left-- > 0 ? "x" : " "}] ${task}`).join("\n"),
    ),
  )
}

/** What the sidebar counts of such a build. */
export const buildList = (slices: DemoSlices, ticked: number) => ({
  at: 0,
  items: countedSlices(slicesOf(checklist(slices, ticked).join("\n"))),
})

/** `02-implement.md`: the agent's slices, then what it said while it built. */
export const buildText = (
  title: string,
  build: {
    slices?: DemoSlices | undefined
    ticked?: number | undefined
    said: readonly string[]
  },
): string =>
  joined([
    `# ${title} · the build\n`,
    ...checklist(build.slices ?? [], build.ticked),
    `${OWN_PART}\n`,
    section(OWN_HEADINGS.said, bullets(build.said)),
  ])

const pointLine = ({ point, title, state, words, otherwise, proof }: ProofRow): string => {
  if (proof !== undefined) return `${point}. ${title}${PROOF_MARKS[proof.by](proof.command)}`
  const left = otherwise?.startsWith("Left open") ? otherwise.replace("Left", "left") : undefined
  return `${point}. ${title}${state === "proven" ? "" : ` · ${left ?? words.toLowerCase()}`}`
}

/** `03-verify.md`: each point with its proof, and what ran. */
export const resultText = (
  title: string,
  result: {
    why: string
    changed: string
    proof: readonly ProofRow[]
    checks: readonly string[]
  },
): string =>
  joined([
    `# ${title}\n`,
    OURS,
    section("Why", result.why),
    section("What changed", result.changed),
    section("Checks", bullets(result.checks)),
    section("Done means", result.proof.map(pointLine).join("\n")),
  ])
