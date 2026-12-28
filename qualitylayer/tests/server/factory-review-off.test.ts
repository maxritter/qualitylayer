// A review in a factory's own reviews stage that does not run: switched off it says where, and only
// one with nothing to do on this change is "Not needed".
import { expect, test } from "bun:test"
import { stageReviews } from "../../src/core/factory-runtime/stage-reviews.ts"
import type {
  FactoryReviewDef,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../src/factory-contracts.ts"
import { endWords } from "../../src/ui/steps/progress/items.ts"
import { recordItem } from "../../src/ui/steps/progress/record-items.ts"

type Origin = ResolvedFactoryRun["parameters"][string]["origin"]

/** The row of one review, as the stage's page shows it. */
function row(
  review: Partial<FactoryReviewDef>,
  { origin = "factory", factoryId = "acme/own" }: { origin?: Origin; factoryId?: string } = {},
) {
  const run = {
    factoryId,
    parameters: { reviewMode: { value: "off", origin } },
    pinnedSpec: {
      blueprint: { stages: {} },
      reviews: { code: { id: "code", kind: "code", label: "Code review", ...review } },
    },
    attempts: [],
  } as unknown as ResolvedFactoryRun
  const [standing] = stageReviews(
    run,
    {} as never,
    { parallel: ["code"] } as unknown as FactoryStageDef,
    {} as StageAttemptRecord,
    { files: ["src/app.ts"], digest: "d1" },
  )
  if (!standing?.record) throw new Error("The review is not settled")
  // Whatever the reason, it never holds the stage.
  expect(standing).toMatchObject({ state: "settled", record: { outcome: "not-needed" } })
  return endWords(recordItem(run.pinnedSpec, standing.record, "review-code"), 0)
}

const mode = { param: "reviewMode" }

test("a review that is switched off says it was not run, and where it is off", () => {
  expect(row({ mode }, { origin: "overlay" })).toBe("Not run · off in Settings")
  expect(row({ mode }, { origin: "launch" })).toBe("Not run · off for this task")
  expect(row({ mode })).toBe("Not run · off in the factory's own file")
  expect(row({ mode: "off" })).toBe("Not run · off in the factory's own file")
  expect(row({ mode: "always", points: { change: "off" } })).toBe(
    "Not run · off in the factory's own file",
  )
  // Standard has no file a person writes: its choices are the ones in Settings.
  expect(row({ mode: "off" }, { factoryId: "ql/standard" })).toBe("Not run · off in Settings")
})

test("a review with nothing to do on this change is not needed", () => {
  expect(row({ mode: "always", when: { changed: ["**/*.sql"] } })).toBe(
    "Not needed · nothing it reads changed",
  )
})
