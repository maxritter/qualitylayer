// The pathspecs that say what of a change is code: never the plan's own documents, and for what may be
// added beside a finished review, not tests and docs either.

import { shellQuote } from "../shell.ts"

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

export const zPaths = (out: string) => out.split("\0").filter((path) => path !== "")

/** The pathspecs of a task's own production code: its paths, without the plan folder and, when asked, tests and docs. */
export const productionSpecs = (local: string[], withoutTests: boolean) => [
  ...local.map((path) => `:(literal)${path}`),
  ":(exclude)docs/plans/**",
  ...(withoutTests ? REVIEWER_TEST_PATHS : []),
]

/** The pathspecs of the code under review; another build's files are left out. */
export const codePaths = (leaveOut: readonly string[]): string =>
  [
    ".",
    ...[":(exclude)docs/plans/**", ...leaveOut.map((path) => `:(exclude,literal)${path}`)].map(
      shellQuote,
    ),
  ].join(" ")

/** The change under review, code only: the plan's own documents would dominate the diff. */
export function codeDiff(range: string, leaveOut: readonly string[] = []): string {
  return `git diff ${range} -- ${codePaths(leaveOut)}`
}
