// The agreement of a task (`01-plan.md`), for every suite that needs a written Plan.

/**
 * A document's text with the frontmatter of `current` and the body of `text`: the CLI wrote the
 * Plan's frontmatter (the task's identity: layout, type, stage, approvals), the suite writes the words.
 */
export function replaceBody(current: string, text: string): string {
  const closing = current.startsWith("---\n") ? current.indexOf("\n---", 4) : -1
  const head = closing < 0 ? "" : `${current.slice(0, closing + 4)}\n\n`
  const own = text.startsWith("---\n") ? text.indexOf("\n---", 4) : -1
  const body = own < 0 ? text : text.slice(own + 4).replace(/^\n+/, "")
  return `${head}${body}`
}

/** The agreement of a small feature: what is different, two points somebody can check, what stays out. */
export const TASK_PLAN = `---
title: Add a --version flag
type: feature
stage: plan
layout: three
---

# Add a --version flag

## Summary

The CLI prints its version, so people can name the build they report.

## Done means

1. \`app --version\` prints the version from package.json and exits 0.
2. An unknown flag still exits 1.

## Out

No version output per subcommand.

## Decisions

The build passes the version in as a constant, and nothing reads package.json at runtime.

## Decided with you

<!-- ql:decided-by-you -->
<!-- /ql:decided-by-you -->

## Reviews

<!-- ql:reviews -->
<!-- /ql:reviews -->

## Checks

**Trust boundary:** none

**Project checks:** \`bun test\`
`

/** The agreement with these points under Done means, numbered in order. */
export function planWithDoneMeans(points: string[], plan: string = TASK_PLAN): string {
  const written = points.map((point, i) => `${i + 1}. ${point}`).join("\n")
  return plan.replace(/(## Done means\n\n)[\s\S]*?(?=\n## )/, `$1${written}\n`)
}
