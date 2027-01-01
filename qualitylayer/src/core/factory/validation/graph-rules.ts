// Whether a factory can finish: every stage has a way out somebody can take, and no way ends the run
// around the person's final approval.
import type {
  FactoryDiagnostic,
  FactoryEdgeDef,
  FactorySpec,
  FactoryStageDef,
} from "../../../factory-contracts.ts"
import { assertCompletableGraph, completesRun } from "../../factory-runtime/completable-graph.ts"

type Fact = FactoryEdgeDef["fact"]

/** What a stage reports when all went well. */
function goodFacts({ gates, parallel, suite, surface }: FactoryStageDef): Fact[] {
  const passed = Object.values(gates).flatMap(({ kind }): Fact[] =>
    kind === "publish" ? ["publish.done", "publish.declined"] : ["gate.approved", "gate.skipped"],
  )
  if (passed.length > 0) return passed
  if (surface === "reviews" || parallel?.length) return ["reviews.clear"]
  return suite ? ["suite.passed"] : []
}

const stageAt = ({ id, partOf }: FactoryStageDef) =>
  `factory.yaml#/blueprint/stages/${partOf ?? id}/to`

/** A choice needs an agent that ends the stage and names a way. */
function whyNobodyChooses(spec: FactorySpec, stage: FactoryStageDef): string | null {
  if (!stage.to.some(({ choice }) => choice)) return null
  const { surface, guardrails } = stage
  const alone = spec.background === true || spec.kind === "automation"
  const after = "put the choice on a stage of its own after it"
  const reasons: [boolean, string][] = [
    [
      surface === "checks" || surface === "reviews",
      `QualityLayer ends this stage itself: ${after}`,
    ],
    [stage.gateOrder.length > 0, `its approval decides where it goes: ${after}`],
    [surface === "plan" || surface === "verify", `this stage ends with its page: ${after}`],
    [
      Boolean(stage.when || guardrails?.onExceed === "skip" || (alone && guardrails)),
      "it can be passed over, and then nobody chooses: take away its `when` or limit, or give it one way on",
    ],
  ]
  return reasons.find(([holds]) => holds)?.[1] ?? null
}

function stageProblem(spec: FactorySpec, stage: FactoryStageDef): string | null {
  const unchosen = whyNobodyChooses(spec, stage)
  if (unchosen !== null) return unchosen
  const facts = goodFacts(stage)
  const taken = stage.to.some(
    ({ fact, choice }) => choice || fact === undefined || fact === "always" || facts.includes(fact),
  )
  if (taken || completesRun(stage)) return null
  return facts.length === 0
    ? "nobody can take a way out of this stage: it has no approval, checks or reviews that could report one. Leave the `fact` out"
    : `nobody can take a way out of this stage: name one for ${facts.join(" or ")}`
}

const problem = (file: string, message: string): FactoryDiagnostic => ({
  severity: "error",
  code: "ql.graph",
  file,
  message,
})

/** The first reason a factory that reads well could still never finish, or null. */
export function graphProblem(spec: FactorySpec): FactoryDiagnostic | null {
  const { stages, start } = spec.blueprint
  const isRound = spec.background && Object.keys(spec.automations).length > 0
  for (const stage of Object.values(stages)) {
    if (isRound && stage.to.some(({ choice }) => choice))
      return problem(
        stageAt(stage),
        "a round has nobody who chooses a way: give this stage one way on",
      )
    const found = stageProblem(spec, stage)
    if (found !== null) return problem(stageAt(stage), found)
  }
  if (isRound && start.some(({ choice }) => choice))
    return problem(
      "factory.yaml#/blueprint/start",
      "a round has nobody who chooses a way: start it with one stage",
    )
  const graph = assertCompletableGraph(spec)
  return graph.ok ? null : problem("factory.yaml#/blueprint", graph.message)
}
