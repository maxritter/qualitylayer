// Open Factory Spec cross-file rules (SPEC.md §5.1 to §5.5).
import { normalize } from "node:path"
import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import { ownValue } from "../../own-value.ts"
import { type Fields, listOf, textOf } from "../document-values.ts"
import { didYouMean } from "../near-name.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import { addDiag } from "./diagnostics.ts"
import { type FlatScope, type FlatStage, type LoadedFactoryTree, targetsOf } from "./tree.ts"
import { checkTriggers } from "./trigger-rules.ts"

export type OfsRuleInput = {
  model: LoadedFactoryTree
  doc: Fields
  scope: FlatScope | null
  stages: readonly FlatStage[]
  stageKeys: ReadonlySet<string>
  foremen: readonly string[]
  out: FactoryDiagnostic[]
}

export const foremenOf = (model: LoadedFactoryTree): string[] =>
  Object.entries(model.workers)
    .filter(([, worker]) => worker.frontmatter?.workerRole === "foreman")
    .map(([name]) => name)

function checkCodeForges({ doc, out }: OfsRuleInput): void {
  const repositories = listOf(doc.repositories).filter(isRecord)
  if (listOf(doc.codeForges).length > 1 && repositories.some((repo) => !repo.codeForge)) {
    addDiag(
      out,
      "ofs.code-forge",
      "factory.yaml",
      "several code forges: every repository must name its own",
    )
  }
}

function checkForeman({ model, doc, foremen, out }: OfsRuleInput): void {
  if (foremen.length !== 1) {
    addDiag(
      out,
      "ofs.foreman",
      "workers/",
      `exactly one foreman is needed, found ${foremen.length}`,
    )
  }
  if (!isRecord(doc.blueprint)) return
  if (doc.blueprint.worker !== foremen[0]) {
    addDiag(
      out,
      "ofs.root-worker",
      "factory.yaml#/blueprint/worker",
      "the root scope's worker must be the foreman",
    )
  }
  for (const [name, worker] of Object.entries(model.workers)) {
    if (worker.frontmatter?.spawnableBy !== undefined) {
      addDiag(
        out,
        "ofs.spawnable-by",
        `workers/${name}/worker.md`,
        "spawnableBy is not allowed beside a blueprint",
      )
    }
  }
}

/** A worker of this factory that has no file; a name with a slash belongs to another package. */
const isUnknownWorker = (model: LoadedFactoryTree, name: unknown): name is string =>
  typeof name === "string" && !ownValue(model.workers, name) && !name.includes("/")

const isFactoryFile = (model: LoadedFactoryTree, file: string): boolean =>
  !normalize(file).startsWith("..") && !file.startsWith("/") && model.has(file)

function checkStage(
  model: LoadedFactoryTree,
  { stage, scope, path }: FlatStage,
  out: FactoryDiagnostic[],
): void {
  if (!stage.extends && isUnknownWorker(model, stage.worker)) {
    addDiag(
      out,
      "ofs.stage-worker",
      `factory.yaml#${path}/worker`,
      `no workers/${stage.worker}/worker.md.${didYouMean(stage.worker, Object.keys(model.workers))}`,
    )
  }
  const file = textOf(recordOrEmpty(stage.prompt).file)
  if (file !== undefined && !isFactoryFile(model, file)) {
    addDiag(
      out,
      "ofs.prompt-file",
      `factory.yaml#${path}/prompt`,
      `${file} is not a file inside the factory root`,
    )
  }
  for (const target of targetsOf(stage.to)) {
    if (target === "end" || target in scope.stages) continue
    addDiag(out, "ofs.edge-target", `factory.yaml#${path}/to`, noStage(target, scope))
  }
}

const noStage = (target: string, { stages }: FlatScope): string =>
  `${target} is no stage of this factory.${didYouMean(target, Object.keys(stages))}`

function checkStages({ model, stages, out }: OfsRuleInput): void {
  for (const flat of stages) checkStage(model, flat, out)
}

function reachesEnd({ start, stages }: FlatScope): boolean {
  const reached = new Set<string>()
  const queue = targetsOf(start?.to)
  for (const at of queue) {
    if (at === "end") return true
    if (reached.has(at) || !(at in stages)) continue
    reached.add(at)
    queue.push(...targetsOf(stages[at]?.to))
  }
  return false
}

function checkStart({ scope, out }: OfsRuleInput): void {
  if (scope === null) return
  const lost = targetsOf(scope.start?.to).filter((to) => to === "end" || !(to in scope.stages))
  for (const target of lost)
    addDiag(out, "ofs.edge-target", `factory.yaml#${scope.path}/start`, noStage(target, scope))
  // A way to a stage that is not there is named above; what it cuts off needs no second message.
  const isCut = Object.values(scope.stages).some(({ to }) =>
    targetsOf(to).some((target) => target !== "end" && !(target in scope.stages)),
  )
  if (lost.length === 0 && !isCut && !reachesEnd(scope))
    addDiag(
      out,
      "ofs.end-reachable",
      `factory.yaml#${scope.path}`,
      "end cannot be reached from start",
    )
}

const isUnnamedSchedule = (trigger: unknown): boolean => {
  const { schedule } = recordOrEmpty(trigger)
  return isRecord(schedule) && !schedule.name
}

function checkAutomations({ model, stageKeys, out }: OfsRuleInput): void {
  for (const [name, automation] of Object.entries(model.automations)) {
    const { stage, worker, triggers } = automation.frontmatter ?? {}
    const where = `automations/${name}/automation.md`
    if (typeof stage === "string" && !stageKeys.has(stage)) {
      const meant = didYouMean(stage, [...stageKeys])
      addDiag(out, "ofs.automation-stage", where, `${stage} is no stage of the blueprint.${meant}`)
    }
    if (isUnknownWorker(model, worker)) {
      addDiag(out, "ofs.automation-worker", where, `no workers/${worker}/worker.md`)
    }
    if (listOf(triggers).filter(isUnnamedSchedule).length > 1) {
      addDiag(
        out,
        "ofs.schedule-name",
        where,
        'only one schedule may go without a name: write schedule: { name: friday, cron: "0 15 * * 5" }',
      )
    }
  }
}

function checkRunners({ model, doc, out }: OfsRuleInput): void {
  const named = [
    recordOrEmpty(doc.workerDefaults).runner,
    ...Object.values(model.workers).map((worker) => worker.frontmatter?.runner),
  ]
  for (const ref of named) {
    if (typeof ref === "string" && !ref.includes("/") && !ownValue(model.runners, ref)) {
      addDiag(out, "ofs.runner", "factory.yaml", `no runners/${ref}.yaml`)
    }
  }
}

export function checkOfsRules(input: OfsRuleInput): void {
  checkCodeForges(input)
  checkForeman(input)
  checkStages(input)
  checkStart(input)
  checkAutomations(input)
  checkTriggers(input.model, input.out)
  checkRunners(input)
}
