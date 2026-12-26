// Judge brief composition for fresh-context verification helpers.

import {
  BUDGET_MINUTES,
  briefDocuments,
  briefProgressSection,
  briefRules,
  briefText,
  clamp,
  type Helper,
  NO_BASE,
  saveProof,
} from "./briefs.ts"
import { judgeParts } from "./briefs-judge-parts.ts"
import type { ReaderPackage } from "./build-package.ts"
import { verifyLogPath } from "./docs/build-log.ts"
import { agentFileOf, CHECKS_RECORD } from "./docs/names.ts"
import { allTasks, type Outline } from "./docs/outline.ts"
import { describeShare, type JudgeShare, stepsAreProved } from "./docs/rules/judge-shares.ts"
import { shellQuote } from "./shell.ts"
import type { Task } from "./task/store.ts"
import { type Assignment, codeDiff } from "./verification.ts"

export { judgeParts }

const SHARE_BODY_KIND: Record<string, (share: JudgeShare) => string[]> = {
  "step:diff": () => [
    "Review the integrated change on its assigned source and check the recorded evidence yourself. The acceptance helpers run their assigned steps and record their own verdicts.",
    "- **Review of the whole diff:** the `review` line and its findings, including files changed outside every Files block (Verify's own lanes and the fix helpers are in scope), and each card's done lines against the code.",
    "Record no `acceptance`, `done`, `dod`, `scenario` or `check` line.",
  ],
  "step:slices": (share) => [
    `Run these steps of the Plan's Acceptance test:\n\n- **Steps:** ${share.steps.join(", ")}. Run each as written, then probe one or two inputs past it (empty, invalid, boundary). A step that needs the person's own account, device or an app you cannot run is \`[USER]\`, opened with the question they are asked.`,
    "Record one `acceptance A<n>` line per step of your share. Record no `check`, `done` line and no clean `review` line: the diff-wide judge records the `review`; a defect you meet is a `[FAIL] review:` line. Run whatever you need to prove your lines, once.",
  ],
  "flat:diff": () => [
    "Review the integrated change on its assigned source and check the recorded evidence yourself. The acceptance helpers check each task's definition of done and the scenarios.",
    `- **The checks:** cite the CLI's \`${CHECKS_RECORD}\`, or \`## Checks\` in \`${agentFileOf("implement")}\` for earlier runs. Record one \`check\` line per command.\n` +
      "- **The acceptance test:** one `acceptance A<n>` line per step of the Plan's Acceptance test, run as it says.\n" +
      "- **Done means:** one `done <n>` line per item of *Done means*.\n" +
      "- **Review of the whole diff:** the `review` line and its findings, including files changed outside every Files block (Verify's own lanes and the fix helpers are in scope).",
    "Record no `dod` or `scenario` line.",
  ],
  "flat:slices": (share) => [
    `Judge these:\n\n- **Definition of done:** every bullet of ${share.tasks.join(", ")}.\n` +
      `- **Scenarios:** ${share.scenarios.length > 0 ? `${share.scenarios.join(", ")}, step by step and probed past the script, as above` : "none"}.\n` +
      "- **Review:** the diff of the files in those tasks' Files blocks and the deviations that name them.",
    "Record one `dod T<n>` line per task and one `scenario <n>` line per scenario of your share. Record no `check`, `acceptance`, `done` line and no clean `review` line: the diff-wide judge records those. Run whatever you need to prove your lines, once.",
  ],
}

function shareBody(share: JudgeShare, byStep: boolean): string[] {
  const key = `${byStep ? "step" : "flat"}:${share.kind === "diff" ? "diff" : "slices"}`
  const render = SHARE_BODY_KIND[key]
  return render ? render(share) : []
}

/**
 * What a judge of a large build is told about its share. It replaces the single judge's "one
 * block" record: each judge appends its own part, beside the others, to the same iteration.
 */
function shareSection(share: JudgeShare, iteration: number, byStep: boolean): string {
  const part = `### Iteration ${iteration} · share ${share.n}`
  const evidence = `it${iteration}-s${share.n}-…`
  const intro =
    `## Your share: ${describeShare(share)}\n\nThis build is too large for one judge: ${share.of} ` +
    "judges work at the same time, each on its own share. Do not wait for them. " +
    "Where the rules above say to judge everything, they mean your share."
  const record = `Name your evidence files \`${evidence}\` and finish with \`--share ${share.n}\` as shown in **Record and finish** below (it updates only \`${part}\` safely without racing other shares).`
  return [intro, ...shareBody(share, byStep), record].join("\n\n")
}

/** What the judge is told about the items of its assignment: how to record each, and what not to judge. */
function itemSections(task: Task, assignment: Assignment, share: JudgeShare | undefined): string[] {
  const out: string[] = []
  const finishFlags = share !== undefined ? ` --share ${share.n}` : ""
  out.push(
    "## Record and finish\n\n" +
      `Record each item as you finish it with \`qualitylayer verdict ${assignment.id} "<item>" pass|fail|missing|user|note "<evidence>" [--evidence <returned file>]${finishFlags} --task ${task.slug}\` ` +
      `(use \`check\` for each recorded command, not \`check all\`; acceptance passes require \`--evidence\` with the exact returned \`file\`; run commands with \`qualitylayer verdict run ${assignment.id} --task ${task.slug} -- <program> [args…]\`, which starts in the repository root, so name a subfolder project's folder with the tool's own option, such as \`bun run --cwd <folder> test <file>\`). ` +
      "This command saves a receipt. " +
      `When done, run \`qualitylayer verdict finish ${assignment.id}${finishFlags} --task ${task.slug}\` to write and validate your assigned Verify iteration or share block in one step.`,
  )
  if (assignment.ignored && assignment.ignored.length > 0) {
    out.push(
      "## Ignored by git\n\nThe Plan names these paths, but git ignores them (generated or local-only " +
        `files): ${assignment.ignored.map((p) => `\`${p}\``).join(", ")}. Record no \`[MISSING]\` for ` +
        "them and never judge a card bullet against them; judge what generates them instead.",
    )
  }
  // The diff-wide judge (or the only judge) records these; a judge of slices does not repeat them.
  if (share?.kind !== "slices") {
    const exempt = (assignment.outline ? allTasks(assignment.outline) : [])
      .filter((c) => c.testFirst?.kind === "trivial" || c.testFirst?.kind === "qualification")
      .map((c) => c.id)
    if (exempt.length > 0) {
      out.push(
        "## Cards that need no failing test\n\n" +
          `${exempt.join(", ")}: marked \`**Trivial:**\` or \`**Qualification:**\`, the Plan's approved ` +
          "exemption from a failing test. Their missing red run is no finding: write no `[NOTE]` and no " +
          "other line about it, and judge their verify command as their proof.",
      )
    }
  }
  return out
}

/**
 * A judge's minutes grow with what it must judge: each task's bullets take time. Ten minutes for 27
 * tasks left it no time for the definition-of-done lines.
 */
export function judgeMinutes(outline: Outline | undefined): number {
  if (outline === undefined) return BUDGET_MINUTES.judge
  return clamp(Math.ceil(allTasks(outline).length * 0.75), BUDGET_MINUTES.judge, 60)
}

/** What a lone judge's record needs to be accepted, and the step that proves it before the report. */
function recordMustValidate(task: Task): string {
  return (
    "## Your record must validate\n\n`qualitylayer verdict finish` writes and validates your block automatically. " +
    `If you edit \`${agentFileOf("verify")}\` directly, cite each proof file in backticks and run \`qualitylayer validate ${agentFileOf("verify")} --task ${task.slug}\` before reporting.`
  )
}

function assignmentHeaderSections(assignment: Assignment, share: JudgeShare | undefined): string[] {
  const out: string[] = []
  if (assignment.head !== undefined) {
    out.push(
      assignment.recovery !== undefined
        ? `Selected review commit: \`${assignment.head}\`. Review it in the selected checkout.`
        : `Working-tree HEAD at assignment: \`${assignment.head}\`. Follow the assigned working-tree scope, including its local inputs, and report what you execute.`,
    )
  }
  out.push(
    `Record this field verbatim in ${share === undefined ? "this iteration" : "your part"}:\n\n**Assignment:** ${assignment.id}\n\nWrite no revision or commit hash: QualityLayer records it.`,
  )
  return out
}

function rerunSection(assignment: Assignment): string | null {
  if (assignment.after === undefined) return null
  const sameHead = assignment.head === undefined || assignment.after.head === assignment.head
  const range = sameHead ? assignment.after.head : `${assignment.after.head}..${assignment.head}`
  return briefText("judge-rerun")
    .replaceAll("{previous}", String(assignment.after.iteration))
    .replaceAll("{fix}", codeDiff(shellQuote(range)))
}

type JudgeHelperOptions = {
  progress?: string
  share?: JudgeShare
  committedDiff?: boolean
}

function judgeAssignmentNote(
  assignment: Assignment | undefined,
  committedDiff: boolean | undefined,
): string | undefined {
  return committedDiff
    ? assignment?.note?.replace(
        "The diff against the effective base includes tracked working edits with the normal exclusions; inspect directly the untracked files it does not leave out.",
        "The diff above shows committed changes. Inspect local inputs recorded for your assignment separately.",
      )
    : assignment?.note
}

function buildJudgeMeta(
  options: JudgeHelperOptions,
  assignment: Assignment | undefined,
): Partial<Helper> {
  const { share, progress } = options
  return {
    ...(progress !== undefined ? { id: progress } : {}),
    ...(share !== undefined ? { share } : { minutes: judgeMinutes(assignment?.outline) }),
    ...(assignment?.after !== undefined ? { rechecks: assignment.after.iteration } : {}),
  }
}

/** The judge sees what its job needs and the diff, never the build's conversation. */
export function judgeHelper(
  task: Task,
  iteration: number,
  base: string | null,
  diff: string,
  ...rest: [pkg: ReaderPackage, assignment?: Assignment, options?: JudgeHelperOptions]
): Helper {
  const [pkg, assignment, options = {}] = rest
  const label = "build session, no helpers available"
  const bugfix = task.type === "bugfix" ? `\n\n${briefText("judge-bugfix")}` : ""
  const { share } = options
  const record = verifyLogPath(task)
  const treeNote = judgeAssignmentNote(assignment, options.committedDiff)
  const whereToRecord =
    share === undefined
      ? `Record your verdicts as \`### Iteration ${iteration}\` at the end of the \`## Verification\` section of \`${record}\`, and ${saveProof(task)}.`
      : `Record your part at the end of the \`## Verification\` section of \`${record}\`, and ${saveProof(task)}.`
  const byStep =
    share !== undefined &&
    (share.steps.length > 0 ||
      (assignment?.outline !== undefined && stepsAreProved(assignment.outline)))
  const rerun = assignment ? rerunSection(assignment) : null
  const progress =
    options.progress !== undefined
      ? [
          briefProgressSection(
            options.progress,
            "each check, scenario, acceptance step and review area",
            task.slug,
          ),
        ]
      : []
  return {
    role: "judge",
    when: "start",
    ...buildJudgeMeta(options, assignment),
    brief: [
      `${briefText("judge")}${bugfix}`,
      ...briefDocuments(pkg),
      `## Your assignment\n\nThe repository is \`${task.repoRoot}\`. The change is \`${diff}\`${base === null ? NO_BASE : ""}. ${whereToRecord}`,
      share !== undefined ? shareSection(share, iteration, byStep) : recordMustValidate(task),
      ...(treeNote !== undefined ? [`## The tree you judge\n\n${treeNote}`] : []),
      ...(assignment ? assignmentHeaderSections(assignment, share) : []),
      ...(assignment ? itemSections(task, assignment, share) : []),
      ...(rerun !== null ? [rerun] : []),
      ...progress,
      briefRules({ next: true }),
    ].join("\n\n"),
    fallback:
      share === undefined
        ? `Judge the build yourself under the brief's rules, and write \`**Judge:** ${label}\` in the iteration so a reviewer can tell.`
        : `Judge every share of the build yourself, one after another, under the briefs' rules, and write each part as its brief says with \`**Judge:** ${label}\` so a reviewer can tell.`,
  }
}
