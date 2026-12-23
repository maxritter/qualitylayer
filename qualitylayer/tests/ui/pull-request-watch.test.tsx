// The agent's watch of the open pull request, in the words the sidebar and the list share: which check
// it fixes on which attempt, that it resolves conflicts, that the checks pass, that it stopped after
// three attempts and what still fails, and whether QualityLayer woke it.

import { describe, expect, test } from "bun:test"
import type { PrWatch, PullRequestLife } from "../../src/core/ship/pr-words.ts"
import { pullRequestLine } from "../../src/ui/shell/lines.ts"
import { pullRequestItems } from "../../src/ui/steps/progress/pull-request-items.ts"

const watch = (over: Partial<PrWatch> = {}): PrWatch => ({
  url: "https://github.com/acme/web/pull/412",
  state: "watching",
  attempt: 0,
  max: 3,
  failing: [],
  base: "main",
  files: [],
  at: 1,
  ...over,
})

const life = (over: Partial<PullRequestLife> = {}): PullRequestLife => ({
  url: "https://github.com/acme/web/pull/412",
  number: 412,
  state: "open",
  head: "abc",
  base: "main",
  branch: "feature/version",
  checks: [{ name: "test", result: "failed", detail: "https://ci.example/run/9" }],
  threads: [],
  changesRequested: false,
  reviewers: [],
  stats: null,
  readAt: 1,
  followed: true,
  waiting: {
    threads: 0,
    threadIds: [],
    failing: 0,
    changes: false,
    fixReady: false,
    left: false,
    since: null,
  },
  ...over,
})

describe("the watch in the list", () => {
  const first = (over: Partial<PrWatch>) => {
    const [item] = pullRequestItems(life({ watch: watch(over) }))
    return `${item?.title}: ${item?.state}`
  }

  test("each state of the watch", () => {
    expect(first({})).toBe("Agent is watching checks: working")
    expect(first({ state: "fixing", attempt: 2, failing: ["test"] })).toBe(
      "Fixing test · attempt 2 of 3: working",
    )
    expect(first({ state: "fixing", attempt: 1, failing: ["test", "types", "lint"] })).toBe(
      "Fixing test and 2 more · attempt 1 of 3: working",
    )
    expect(first({ state: "resolving", attempt: 1 })).toBe("Resolving conflicts: working")
    expect(first({ state: "green" })).toBe("Checks pass: done")
    expect(first({ state: "gave-up", attempt: 3, failing: ["test"] })).toBe(
      "Stopped after 3 attempts: test still fails: failed",
    )
    expect(first({ state: "gave-up", attempt: 3, files: ["src/a.ts"] })).toBe(
      "Stopped after 3 attempts: conflicts still remain: failed",
    )
  })

  test("a wake-up says what it was about, and why there was none", () => {
    const wake = (over: object) =>
      pullRequestItems(
        life({ wake: { at: 1, what: "failing checks (test)", ...over } as never }),
      )[0]
    expect(wake({ state: "woken" })?.title).toBe("Agent woken about failing checks (test)")
    const skipped = wake({ state: "skipped", reason: "Already woken 3 times in the last 24 hours" })
    expect(skipped?.title).toBe("Agent not woken about failing checks (test)")
    expect(skipped?.detail?.text).toBe("Already woken 3 times in the last 24 hours")
  })
})

describe("the sidebar's pull request line says the same", () => {
  const sidebar = (pullRequest: PullRequestLife | undefined) =>
    pullRequestLine({ stage: "shipped", pullRequest })

  test("each state of the watch, in the card's words after Pull request", () => {
    expect(sidebar(life({ watch: watch() }))).toBe("Pull request · agent is watching checks")
    expect(
      sidebar(life({ watch: watch({ state: "fixing", attempt: 2, failing: ["test"] }) })),
    ).toBe("Pull request · fixing test · attempt 2 of 3")
    expect(sidebar(life({ watch: watch({ state: "resolving", attempt: 1 }) }))).toBe(
      "Pull request · resolving conflicts",
    )
    expect(sidebar(life({ watch: watch({ state: "green" }) }))).toBe("Pull request · checks pass")
    expect(
      sidebar(
        life({
          watch: watch({ state: "gave-up", attempt: 3, failing: ["test"] }),
          waiting: { ...life().waiting, failing: 1 },
        }),
      ),
    ).toBe("Pull request · stopped after 3 attempts: test still fails")
  })

  test("with no watch the line is what it was", () => {
    expect(sidebar(life())).toBe("Pull request · open")
  })
})
