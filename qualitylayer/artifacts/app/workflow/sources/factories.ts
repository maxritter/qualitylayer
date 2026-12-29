// Writes factories.js, the data behind "Click through any factory" (factories.html): every shipped factory's stages
// with what each stop asks, which checks and reviews run, and where the task goes from there. Read from the App's
// own copy of the shipped factories, so the page says what the files say.
//
//   bun sources/factories.ts      from this folder
import type { FactorySpec, FactoryStageDef } from "../../../../src/factory-contracts.ts"
import builtins from "../../../../src/ui/demo/factory-builtins.json" with { type: "json" }
import { blockName } from "../../../../src/ui/factory/factory-words.ts"
import { checkName } from "../../../../src/ui/steps/factory/stage-words.ts"

const stop = (stage: FactoryStageDef) =>
  Object.values(stage.gates).find((gate) => gate.kind !== "publish")

type Named = Parameters<typeof checkName>[0]

function stageOf(spec: FactorySpec, stage: FactoryStageDef) {
  const gate = stop(stage)
  const steps = spec.suites?.[stage.suite ?? ""]?.steps ?? []
  const nameOf = (id: string) => spec.blueprint.stages[id]?.displayName ?? id
  return {
    name: stage.displayName,
    surface: stage.surface,
    kind: spec.kind === "automation" ? "report" : gate ? "stop" : "work",
    ask: gate?.prompt ?? stage.outputs ?? "",
    rows: [
      ...steps.map((step) =>
        checkName(spec as Named, {
          stepId: step.id,
          component: step.kind === "component" ? step.component : null,
        }),
      ),
      ...(stage.parallel ?? []).map((id) => checkName(spec as Named, { stepId: id, component: null })),
    ],
    always: (stage.planSections ?? []).flatMap((edit) =>
      edit.op === "add"
        ? [edit.title]
        : edit.op === "component"
          ? [edit.title ?? blockName(edit.component)]
          : [],
    ),
    back: [
      ...new Set(
        stage.to
          .filter((edge) => /changes-requested|failed|blocking/.test(edge.fact ?? ""))
          .map((edge) => nameOf(edge.stage)),
      ),
    ],
    publishes: Object.values(stage.gates).some((each) => each.kind === "publish"),
    skips: gate?.skipWhen !== undefined,
    rounds: stage.loop?.maxRounds ?? null,
  }
}

const factories = Object.values(
  builtins.factories as unknown as Record<string, { spec: FactorySpec }>,
).map(({ spec }) => ({
  name: spec.name,
  ...(spec.background ? { background: true } : {}),
  stages: spec.blueprint.stageOrder.map((id) =>
    stageOf(spec, spec.blueprint.stages[id] as FactoryStageDef),
  ),
}))

await Bun.write(
  new URL("../factories.js", import.meta.url),
  `// Written by sources/factories.ts from the shipped factories. Change the script or the factory, not this file.\nwindow.FACTORIES = ${JSON.stringify(factories, null, 1)}\n`,
)
console.log(`${factories.length} factories, ${factories.flatMap((f) => f.stages).length} stages`)
