// Scope's two headings mean the same to everyone who reads them; above all, a repository is approved
// under In scope alone.

import { expect, test } from "bun:test"
import { scopeText } from "../../src/core/docs/scope.ts"
import { approvedRepositoriesFromPlan } from "../../src/core/git/implement-repository.ts"
import { notDoingOf } from "../../src/core/review/walkthrough-parts.ts"
import { planLists } from "../../src/core/task/items-plan-parts.ts"
import { scopeOf } from "../../src/ui/steps/plan/scope-model.ts"

const repo = (name: string) => `- **Repository:** \`/work/${name}\``
const plan = (...scope: string[]) =>
  `# Plan\n\n## Scope\n\n${scope.join("\n")}\n\n## Approach\n\nx\n`

test.each([
  "Out",
  "Out of scope",
  "OUT OF SCOPE",
  "Later",
  "In a later release",
  "Considered",
  "Not in scope",
])("a repository under ### %s is not approved, with or without In scope beside it", (heading) => {
  expect(approvedRepositoriesFromPlan(plan(`### ${heading}`, "", repo("ledger")))).toEqual([])
  expect(
    approvedRepositoriesFromPlan(
      plan(
        `### ${heading}`,
        repo("ledger"),
        "### In",
        repo("billing"),
        `### ${heading}`,
        repo("web"),
      ),
    ),
  ).toEqual(["/work/billing"])
})

test.each(["In", "In scope", "in scope", "In Scope:", "In scope ###"])(
  "a repository under ### %s is approved",
  (heading) => {
    expect(
      approvedRepositoriesFromPlan(
        plan(`### ${heading}`, "", repo("billing"), "", "### Out", repo("web")),
      ),
    ).toEqual(["/work/billing"])
  },
)

test("beside a heading, a repository above it is not approved; a Scope without headings is one list", () => {
  expect(approvedRepositoriesFromPlan(plan(repo("billing"), "", "### Later", "- SMS"))).toEqual([])
  expect(approvedRepositoriesFromPlan(plan(repo("billing"), "- Orders"))).toEqual(["/work/billing"])
})

test("an indented heading ends the list, a heading in a comment or a fence does not count", () => {
  expect(
    approvedRepositoriesFromPlan(plan("### In", repo("billing"), "  ### Out", repo("web"))),
  ).toEqual(["/work/billing"])
  expect(
    approvedRepositoriesFromPlan(
      plan("<!--", "### In", repo("web"), "-->", "### Out", repo("web")),
    ),
  ).toEqual([])
  expect(
    approvedRepositoriesFromPlan(plan("### Out", "```md", "### In", "```", repo("web"))),
  ).toEqual([])
})

test("the page, the review and the items read the short headings as the long ones", () => {
  const short = plan("### In", "- Orders", "### Later", "- Search", "### Out", "- SMS")
  const long = short.replace("### In", "### In scope").replace("### Out", "### Out of scope")
  for (const text of [short, long]) {
    expect(planLists(text)).toMatchObject({ inScope: ["Orders"], outOfScope: ["SMS"] })
    expect(notDoingOf(text)).toEqual(["SMS"])
    expect(scopeOf(text.slice(text.indexOf("## Scope"), text.indexOf("## Approach")))).toEqual({
      inScope: ["Orders"],
      outOfScope: ["SMS"],
    })
  }
  expect(scopeText("- One\n- Two")).toEqual({ headed: false, in: "", out: "" })
})
