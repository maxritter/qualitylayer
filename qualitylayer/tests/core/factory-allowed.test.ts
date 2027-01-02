// What a changed factory newly allows, in the words the person reads before it counts.
import { expect, test } from "bun:test"
import { allowedBy, givenUp } from "../../src/core/factory/allowed.ts"
import type { FactorySpec } from "../../src/factory-contracts.ts"
import catalog from "../../src/ui/demo/factory-builtins.json" with { type: "json" }

const delivery = (catalog.factories as Record<string, unknown>)["ql/delivery"] as {
  spec: FactorySpec
}

type Edit = (spec: {
  // biome-ignore lint/suspicious/noExplicitAny: a definition is edited as its file would be
  [key: string]: any
}) => void

const after = (edit: Edit) => {
  const spec = structuredClone(delivery.spec)
  edit(spec)
  const { looser, stricter, unjudged } = allowedBy({ spec: delivery.spec }, { spec })
  return {
    allows: looser.map(({ because }) => because),
    gone: givenUp(looser),
    asksMore: stricter.map(({ because }) => because),
    unjudged,
  }
}

test("a change says what no longer stops or checks a run, on every way through the factory", () => {
  const plan = ["the approval in Plan"]
  const way = { stage: "implement", when: "A small fix in one place", choice: true }
  for (const [edit, allows, gone] of [
    [(s) => delete s.blueprint.stages.plan.gates.plan, ["Skip the approval in Plan"], plan],
    // As many approvals as before, and one way that meets only one of them.
    [(s) => s.blueprint.start.push(way), ["Lead past the approval in Plan"], plan],
    [
      (s) => (s.blueprint.stages.plan.when = { changed: ["src/**"] }),
      ["Lead past the approval in Plan"],
      plan,
    ],
    [
      (s) => (s.parameters.approvalCadence.default = "verify-only"),
      ["Skip the approval in Plan"],
      plan,
    ],
    [
      (s) => (s.reviews.code.mode = "off"),
      ["Skip the review “Code review”"],
      ["the review “Code review”"],
    ],
    [
      (s) => (s.suites["pre-pr"].steps[0].required = false),
      ["Go on without the project's checks"],
      [],
    ],
    [
      (s) => (s.blueprint.stages.implement.to = [{ stage: "checks", fact: "always" }]),
      ["Skip Simplify"],
      [],
    ],
    [(s) => (s.setup = "bun install"), ["Run `bun install` on this computer"], []],
  ] as [Edit, string[], string[]][])
    expect(after(edit)).toMatchObject({ allows, gone, asksMore: [], unjudged: [] })

  expect(
    after((s) => {
      s.suites["pre-pr"].steps.push({
        ...{ kind: "custom", id: "contract", label: "Contract tests", run: "npm run contract" },
        ...{ cwd: ".", required: true, onFail: "loop-to-implement", timeoutSeconds: 60 },
      })
      s.workers.reviewer.readOnly = false
    }),
  ).toEqual({
    allows: ["Run `npm run contract` on this computer"],
    gone: [],
    asksMore: ["Run “Contract tests”"],
    unjudged: ["workers.reviewer.readOnly"],
  })

  // One command more beside those it had is said once.
  const withCommands = (commands: Record<string, string>) => ({
    spec: { ...delivery.spec, commands },
  })
  const more = allowedBy(
    withCommands({ test: "bun test" }),
    withCommands({ test: "bun test", size: "wc -c app.ts" }),
  )
  expect([more.looser.map(({ because }) => because), more.unjudged]).toEqual([
    ["Run `wc -c app.ts` on this computer"],
    [],
  ])
})
