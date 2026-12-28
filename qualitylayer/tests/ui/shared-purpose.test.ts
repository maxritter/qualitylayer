// What Open shared chooses first and says about the copies here: nothing newer, changed or identical is
// replaced unless the person says so.

import { expect, test } from "bun:test"
import type { KnownShare, SharePreview } from "../../src/core/share/types.ts"
import { firstPurpose, standsWords, takers } from "../../src/ui/open-shared/purpose.ts"

const inTask = (task: string, more: Partial<KnownShare> = {}) =>
  ({
    ...{ kind: "artifact", project: "web", projectName: "Web", title: "Checkout", file: "a.html" },
    ...{ round: 1, relation: "newer", changedHere: false, earlier: "history", task },
    ...{ taskTitle: task, ...more },
  }) as KnownShare
const shared = (known: KnownShare[], more: Partial<SharePreview> = {}): SharePreview => ({
  ...{ ticket: "t", kind: "artifact", design: true, title: "Checkout", purpose: "", round: 2 },
  ...{ sharedAt: null, bytes: 1, omitted: [], comments: [], ways: ["page"], known },
  contents: { pages: ["a"], files: 1, designs: [], variations: 0, notes: 0, comments: 0 },
  ...more,
})

test("only a plain next version of an unchanged copy updates its task by default", () => {
  expect(firstPurpose(shared([inTask("Cards")]))).toBe("update")
  for (const more of [
    { changedHere: true },
    { relation: "older" },
    { relation: "same" },
    { relation: "other" },
  ] as Partial<KnownShare>[])
    expect(firstPurpose(shared([inTask("Cards", more)]))).toBe("start")
})

test("a plan and a design start a task; any other page is kept", () => {
  expect(firstPurpose(shared([]))).toBe("start")
  expect(firstPurpose(shared([], { kind: "plan", ways: ["plan", "page"] }))).toBe("start")
  const { design: _design, ...result } = shared([], { kind: "verify" })
  expect(firstPurpose(result)).toBe("keep")
})

test("the task of the asked project comes first, and one that is closed takes nothing", () => {
  const other = inTask("Form", { project: "pay", projectName: "Payments" })
  const closed = inTask("Old", { why: "That task is closed." } as Partial<KnownShare>)
  const preview = shared([inTask("Cards"), other, closed])
  expect(takers(preview, "pay").map(({ title }) => title)).toEqual(["Form", "Cards"])
})

test("why a task takes it no more is said before that another has it already", () => {
  const same = inTask("Mine", { relation: "same" })
  const closed = inTask("Theirs", { why: "That Plan is approved already." } as Partial<KnownShare>)
  expect(standsWords(shared([same, closed]))).toContain("“Theirs” (Web). That Plan is approved")
  expect(standsWords(shared([same]))).toBe("This version is here already, in “Mine” (Web).")
})
