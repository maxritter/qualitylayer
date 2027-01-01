// What a new task takes from the factory it starts on: its cadence, its place in the App and the
// fields of its front matter.

import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import type { GateMode } from "../config-values.ts"
import type { Frontmatter } from "../docs/frontmatter.ts"
import { FACTORY_LAYOUT, LAYOUT } from "../docs/names.ts"
import { GATE_MODES } from "../flow.ts"
import type { Stage } from "./stages.ts"
import type { Task } from "./store.ts"

/** The approval cadence a factory's run was pinned with. */
export function pinnedGateMode({ parameters, pinnedSpec }: ResolvedFactoryRun): GateMode {
  if (pinnedSpec.background) return "autonomous"
  const planApproval = parameters.planApproval?.value
  if (planApproval === "ask") return "two-gates"
  if (planApproval === "skip")
    return parameters.finalApproval?.value === "skip" ? "autonomous" : "verify-only"
  const cadence = parameters.approvalCadence?.value
  return GATE_MODES.find((mode) => mode === cadence) ?? "two-gates"
}

export function firstStage(run: ResolvedFactoryRun | undefined, oneStep: boolean): Stage {
  if (oneStep) return "chat"
  const [first] = run?.pinnedSpec.blueprint.start ?? []
  // A start that is a choice waits at Plan, before anything is built, until its way is named.
  const start = first?.choice ? undefined : first?.stage
  return (start && run?.pinnedSpec.blueprint.stages[start]?.stepProjection) || "plan"
}

/** Nobody fills in a Plan where the factory has no stage for one: its file keeps the request alone. */
export const plansNothing = (run: ResolvedFactoryRun | undefined): boolean =>
  run !== undefined &&
  !Object.values(run.pinnedSpec.blueprint.stages).some(({ surface }) => surface === "plan")

export const pinnedLayout = (
  run: ResolvedFactoryRun | undefined,
): Required<Pick<Task, "layout">> & Pick<Task, "factory"> =>
  run
    ? {
        layout: FACTORY_LAYOUT,
        factory: {
          id: run.factoryId,
          runId: run.runId,
          definitionDigest: run.definitionDigest,
          ...(run.pinnedSpec.background ? { background: true as const } : {}),
        },
      }
    : { layout: LAYOUT }

export const factoryFields = (factory: Task["factory"]): Frontmatter =>
  factory
    ? {
        factory_id: factory.id,
        factory_run_id: factory.runId,
        ...(factory.definitionDigest ? { factory_digest: factory.definitionDigest } : {}),
        ...(factory.background ? { factory_background: true } : {}),
      }
    : {}
