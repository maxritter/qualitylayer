// Shared types, pathspecs and low-level git helpers for verification receipts.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { emptyOutline, type Outline } from "./docs/outline.ts"
import type { JudgeInputs } from "./git/judge-inputs.ts"
import { shellQuote } from "./shell.ts"
import type { Task } from "./task/store.ts"

export type Assignment = {
  id: string
  revision: string
  context: string
  iteration: number
  /** The commit the judge was assigned at, so a later round can name the fix. */
  head?: string
  source?: JudgeInputs | null
  /** Explicitly selected whole-commit review. Earlier verdicts belong to their original inputs. */
  recovery?: string
  /** Why the judge reads current HEAD in full, when the recorded history was rewritten. */
  note?: string
  /** The task list and scenarios as they stood when this assignment was handed out. */
  outline?: Outline
  /** The IDs of the Plan's Acceptance test steps when this assignment was handed out (`A1`…). */
  acceptance?: string[]
  /**
   * Each step's text then (`A1` → `action → expected`): a recheck carries a
   * step's earlier pass only while the step reads as it did when it was judged.
   */
  stepTexts?: Record<string, string>
  /** A re-judgement after a judged run on unchanged Done means: the fix is the diff since `head` and those `looseFiles`. */
  after?: { iteration: number; head: string; looseFiles?: Record<string, string> }
  /** The whole Plan as it was then: what an assignment handed out before `doneMeans` was kept is compared by. */
  requirements?: string
  /** The Plan's Done means as it was then: a change anywhere else in the Plan ends no recheck. */
  doneMeans?: string
  /**
   * What `context` was made of, kept apart so a stale assignment can say which input changed: the
   * Plan's revision, and the notes of `## Notes` that change the build, one string each.
   */
  inputs?: { plan: string; deviations: string[] }
  /** Paths the Plan names that git ignores or that are generated: not judged, not counted. */
  ignored?: string[]
  /**
   * The independent reviewer also added the missing tests: it adds tests and docs beside its
   * verdicts, so commits that touch only tests and docs after it do not undo its pass.
   */
  combined?: true
  /**
   * The task's own production files that were uncommitted when this assignment was handed out,
   * digested with their bytes (`looseOwn`): the judge reads the working tree, so these are part of
   * what it ruled on. Absent when there were none.
   */
  loose?: string
  /**
   * Each of those files with the digest of its bytes then. A file committed since with the same
   * bytes is still the code the judge read: uncommitted or committed is no change of the source.
   */
  looseFiles?: Record<string, string>
  /** The task's files in the Plan's other repositories, with what each held then. */
  secondCode?: Record<string, string>
  /**
   * A session of the task ran both of QualityLayer's tool hooks before this was handed out
   * (`toolHooksSeen`: hook presence, not a surviving edit record), and what the task's sessions
   * change from here on is kept with the task (`noteOwnChange`, no expiry).
   */
  observed?: true
  result?: "pass" | "fail"
  /** The agent asked for a fresh review (`verify recheck`): this pass no longer stands. */
  withdrawn?: true
  /** When QualityLayer read and counted the round: what changed after it is not judged. */
  counted?: number
  proof?: Record<string, string>
}

export type JudgeAdmission = {
  source: JudgeInputs | null
  head?: string
  /** Why the judge reads current HEAD in full, when the recorded history was rewritten. */
  note?: string
  recovery?: string
}

export type PassStanding = { stands: true } | { stands: false; moved: string[] }

/**
 * What the session may commit of the reviewer's added tests after the judge ruled: tests and
 * Markdown docs. Production code committed since still needs a judge.
 */
const REVIEWER_TEST_GLOBS: readonly string[] = [
  // Any case: `Tests/` and `Test_x.py` are tests on Windows and in .NET repositories too.
  ...[
    "**/tests/**",
    "**/test/**",
    "**/__tests__/**",
    "**/spec/**",
    "**/*.test.*",
    "**/*.spec.*",
    "**/*_test.*",
    "**/*_spec.*",
    "**/test_*.*",
    "**/*.md",
    "docs/**/*.mdx",
  ].map((glob) => `glob,icase)${glob}`),
  // .NET and JVM projects name tests `FooTests.cs` in `Foo.Tests/`; case kept, so `contests/` is not one.
  ...["**/*Tests/**", "**/*Tests.*"].map((glob) => `glob)${glob}`),
]

export const REVIEWER_TEST_PATHS: readonly string[] = REVIEWER_TEST_GLOBS.map(
  (magic) => `:(exclude,${magic}`,
)

/** The same paths as pathspecs that select them: the tests and docs a reviewer may add. */
export const REVIEWER_TEST_SPECS: readonly string[] = REVIEWER_TEST_GLOBS.map(
  (magic) => `:(${magic}`,
)

export const OBJECT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
export const EMPTY_OUTLINE: Outline = emptyOutline()

export const receiptPath = (task: Task) => join(task.runtimeDir, "verification.json")
export const withoutJudgePath = (task: Task) =>
  join(task.runtimeDir, "checked-without-independent-judge.json")

export const zPaths = (out: string) => out.split("\0").filter((path) => path !== "")

/** The pathspecs of a task's own production code: its paths, without the plan folder and, for a combined review, tests and docs. */
export const productionSpecs = (local: string[], combined: boolean) => [
  ...local.map((path) => `:(literal)${path}`),
  ":(exclude)docs/plans/**",
  ...(combined ? REVIEWER_TEST_PATHS : []),
]

/**
 * The commit a combined review's production code is compared with: its recorded source, or, for a
 * run that read the whole tree (`source: null`, as in a shared checkout), the HEAD it was pinned to.
 * Null when there is none to compare with.
 */
export function judgedCommit(assignment: Assignment): string | null {
  const source = assignment.source
  if (source === null)
    return assignment.head !== undefined && OBJECT_ID.test(assignment.head) ? assignment.head : null
  if (!source || !OBJECT_ID.test(source.commit) || !OBJECT_ID.test(source.tree)) return null
  return source.commit
}

/**
 * `git diff --quiet` between two commits over code only: not the plan folder, and for a combined
 * review not the tests and docs its reviewer added. Exit 1 means code differs.
 */
export async function codeDiffCode(
  ctx: Ctx,
  task: Task,
  from: string,
  to: string,
  { combined, only = null }: { combined: boolean; only?: string[] | null },
): Promise<number> {
  const changed = await ctx.git.run(task.repoRoot, [
    "diff",
    "--quiet",
    from,
    to,
    "--",
    ...(only === null ? ["."] : only.map((path) => `:(literal)${path}`)),
    ":(exclude)docs/plans/**",
    ...(combined ? REVIEWER_TEST_PATHS : []),
  ])
  return changed.code
}

/** The pathspecs of the code under review; another build's files (`otherTasksOnly`) are left out. */
export const codePaths = (leaveOut: readonly string[]): string =>
  [
    ".",
    ...[":(exclude)docs/plans/**", ...leaveOut.map((path) => `:(exclude,literal)${path}`)].map(
      shellQuote,
    ),
  ].join(" ")

/**
 * The change under review, code only: the plan's own documents and evidence
 * reach the reader as `context`, and would otherwise dominate the diff.
 */
export function codeDiff(range: string, leaveOut: readonly string[] = []): string {
  return `git diff ${range} -- ${codePaths(leaveOut)}`
}

/** HEAD's commit, or undefined when git cannot name it. */
export async function headNow(ctx: Ctx, task: Task): Promise<string | undefined> {
  const head = await ctx.git.run(task.repoRoot, ["rev-parse", "--verify", "HEAD^{commit}"], {
    fresh: true,
  })
  const sha = head.stdout.trim()
  return head.code === 0 && OBJECT_ID.test(sha) ? sha : undefined
}

/**
 * The production files a commit changed. A merge names the files it left unlike every parent: what
 * it took over whole is not its own. Null when git cannot say.
 */
export async function commitPaths(
  ctx: Ctx,
  task: Task,
  commit: string,
  combined: boolean,
): Promise<string[] | null> {
  const names = await ctx.git.run(
    task.repoRoot,
    [
      ...["diff-tree", "--no-commit-id", "--name-only", "-r", "-c", "--root", "-z", commit],
      ...["--", ".", ":(exclude)docs/plans/**", ...(combined ? REVIEWER_TEST_PATHS : [])],
    ],
    { fresh: true },
  )
  return names.code === 0 ? names.stdout.split("\0").filter((path) => path !== "") : null
}
