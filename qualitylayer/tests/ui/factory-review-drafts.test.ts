// A pull request review's drafts: each comment with its place, whatever way the agent wrote it, and
// the page a finished review opens on.
import { describe, expect, test } from "bun:test"
import type { ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import { buildFactoryStageTabs, viewedFactoryStage } from "../../src/ui/model-tabs-factory.ts"
import { shippedWord } from "../../src/ui/shell/lines.ts"
import {
  changedFilesUrl,
  parseDrafts,
  placeWords,
} from "../../src/ui/steps/factory/review-drafts.ts"

describe("drafts", () => {
  test("a heading with a place is a comment, another heading is the summary", () => {
    const drafts = parseDrafts(
      "## `src/cli.ts:19` · blocks the merge\n\nIt reaches a shell.\n\n```sh\n# `src/x.ts:1` stays in the code\n```\n\n### 2. src/store.ts:4-9\n\nOld files break.\n\n## Summary comment\n\nThanks.",
    )
    expect(drafts).toEqual([
      {
        place: { file: "src/cli.ts", line: 19, end: 19 },
        title: "blocks the merge",
        body: "It reaches a shell.\n\n```sh\n# `src/x.ts:1` stays in the code\n```",
      },
      { place: { file: "src/store.ts", line: 4, end: 9 }, title: "", body: "Old files break." },
      { place: null, title: "Summary comment", body: "Thanks." },
    ])
    expect(drafts?.slice(0, 2).map((d) => d.place && placeWords(d.place))).toEqual([
      "src/cli.ts:19",
      "src/store.ts:4-9",
    ])
  })

  test("a list of places reads the same", () => {
    const drafts = parseDrafts(
      "Two points.\n\n- **`src/cli.ts:19`**: it reaches a shell.\n- `src/store.ts:4` old files break.\n\n## Summary\n\nThanks.",
    )
    expect(drafts?.map((d) => [d.place?.line ?? null, d.title, d.body])).toEqual([
      [null, "", "Two points."],
      [19, "", "it reaches a shell."],
      [4, "", "old files break."],
      [null, "Summary", "Thanks."],
    ])
  })

  test("text that names no place stays text", () => {
    expect(parseDrafts("## Nothing to say\n\nThe change is fine at 10:30.")).toBeNull()
    expect(parseDrafts("")).toBeNull()
  })

  test("the pull request's changed files, from a link alone", () => {
    expect(changedFilesUrl("https://github.com/acme/shop/pull/7#issue")).toBe(
      "https://github.com/acme/shop/pull/7/files",
    )
    expect(changedFilesUrl("https://gitlab.com/a/b/-/merge_requests/3")).toBe(
      "https://gitlab.com/a/b/-/merge_requests/3/diffs",
    )
    for (const other of [undefined, "review pull 7", "javascript:alert(1)//pull/7"])
      expect(changedFilesUrl(other)).toBeNull()
  })
})

describe("a finished review", () => {
  const stage = (id: string, surface: string) => ({ id, surface, displayName: id, gateOrder: [] })
  const attempt = (stageId: string, status: string) => ({
    attemptId: `a-${stageId}`,
    stageId,
    status,
    visit: 1,
    transitionTaken: { to: "next" },
  })
  const run = {
    factoryId: "ql/pr-review-triage",
    executingStageId: null,
    pinnedSpec: {
      kind: "review",
      blueprint: {
        stageOrder: ["reviews", "findings"],
        stages: { reviews: stage("reviews", "reviews"), findings: stage("findings", "stage") },
      },
    },
    attempts: [attempt("reviews", "failed"), attempt("findings", "passed")],
  } as unknown as ResolvedFactoryRun
  const task = { factoryRun: run, action: null } as unknown as TaskDetail

  test("opens on its drafts, where Verify has nothing to show", () => {
    expect(viewedFactoryStage(task, { doc: null })).toBe("findings")
    expect(viewedFactoryStage(task, { doc: "verify" })).toBe("findings")
    expect(viewedFactoryStage(task, { doc: "verify", stageId: "reviews" })).toBe("reviews")
  })

  test("found something, and shipped nothing", () => {
    expect(buildFactoryStageTabs(task, run)[0]).toMatchObject({
      tone: "done",
      state: "found something",
    })
    expect(shippedWord({ closing: null, factory: { kind: "review" } })).toBe("Reviewed")
    expect(shippedWord({ closing: null, factory: { kind: "task" } })).toBe("Approved")
  })
})
