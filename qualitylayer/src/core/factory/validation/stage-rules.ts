// QualityLayer's rules for each stage: its key, what it names, where it runs and its components.
import type { ComponentRef } from "../../../factory-contracts.ts"
import { ownValue } from "../../own-value.ts"
import type { ComponentReferenceSite } from "../components/expand.ts"
import { extensionOf, type Fields, isText, listOf } from "../document-values.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import { NO_PAGE } from "../spec/stage-content.ts"
import type { RuleContext } from "./context.ts"
import { addDiag } from "./diagnostics.ts"
import { checkPage } from "./page-rules.ts"
import { expectIfParameter, expectParameter, paramRefsIn } from "./parameter-rules.ts"
import { edgesOf, type FlatStage, stagePromptOf } from "./tree.ts"
import { checkReviewRefs, checkSuiteRefs } from "./work-rules.ts"

const SESSION_STARTS: readonly unknown[] = ["inherit", "continue", "fresh", "same"]

const BUILTIN_RUNNER_TYPES: ReadonlyMap<string, string> = new Map([
  ["ql/local-shell", "local-shell"],
  ["ql/local-cli", "local-cli"],
])

function checkReferences(context: RuleContext, ext: Fields, where: string): void {
  for (const ref of paramRefsIn(ext.when)) expectParameter(context, ref, null, `${where}/when`)
  checkSuiteRefs(context, [ext.suite], where)
  checkReviewRefs(context, ext.parallel, where)
  expectIfParameter(context, recordOrEmpty(ext.session).start, SESSION_STARTS, where)
  const { when } = recordOrEmpty(ext.whileBuilding)
  if (isRecord(when)) expectParameter(context, when, null, `${where}/whileBuilding/when`)
}

function checkRunner(
  { model, out }: RuleContext,
  { runner, surface }: Fields,
  where: string,
): void {
  if (typeof runner !== "string") return
  if (!runner.startsWith("ql/") && !ownValue(model.runners, runner)) {
    addDiag(out, "ql.runner", where, `no runners/${runner}.yaml`)
  }
  const type = BUILTIN_RUNNER_TYPES.get(runner) ?? extensionOf(model.runners[runner]).type
  if (surface === "checks" && type && type !== "local-shell") {
    addDiag(out, "ql.runner", where, "a checks stage runs on a local-shell runner")
  }
}

function checkSectionPlace(
  { out }: RuleContext,
  ext: Fields,
  promptExt: Fields | null,
  where: string,
): void {
  if (promptExt?.sections === undefined) return
  if (ext.surface !== "plan") {
    addDiag(out, "ql.sections", where, "section edits belong to a plan stage")
  }
  if (ext.sections !== undefined) {
    addDiag(
      out,
      "ql.sections",
      where,
      "section edits are given twice: in the prompt file and on the stage",
    )
  }
}

const sitesOf = (
  refs: unknown,
  site: Omit<ComponentReferenceSite, "ref">,
): ComponentReferenceSite[] =>
  listOf(refs)
    .filter(isText)
    .map((ref) => ({ ref: ref as ComponentRef, ...site }))

/** The building blocks and checks a stage names; a Plan with a page of its own names its blocks there. */
function blockSites(ext: Fields, where: string): ComponentReferenceSite[] {
  const { onSlice, onTurnEnd } = recordOrEmpty(ext.whileBuilding)
  const isPagedPlan = ext.surface === "plan" && ext.page !== undefined
  return [
    ...sitesOf(isPagedPlan ? [] : ext.blocks, {
      expectedKinds: ["plan-block", "build-block", "check", "review", "verify-block"],
      where,
    }),
    ...sitesOf(onSlice, {
      expectedKinds: ["check"],
      where: `${where}/whileBuilding/onSlice`,
      requireOnSlice: true,
    }),
    ...sitesOf(onTurnEnd, { expectedKinds: ["check"], where: `${where}/whileBuilding/onTurnEnd` }),
  ]
}

function checkEdgeGates({ out }: RuleContext, stage: Fields, where: string): void {
  const gates = recordOrEmpty(stage.gates)
  for (const [at, edge] of edgesOf(stage.to).entries()) {
    const taken = extensionOf(edge)
    if (typeof taken.gate !== "string") continue
    const gate = gates[taken.gate]
    if (!isRecord(gate)) {
      addDiag(out, "ql.edge-gate", `${where}/to/${at}`, `${taken.gate} is no gate of this stage`)
    } else if (taken.fact === "gate.skipped" && extensionOf(gate).skipWhen === undefined) {
      addDiag(out, "ql.edge-gate", `${where}/to/${at}`, `${taken.gate} cannot be skipped`)
    }
  }
}

function checkStage(context: RuleContext, { key, stage, path }: FlatStage): void {
  const { model, out, componentSites } = context
  const ext = extensionOf(stage)
  const where = `factory.yaml#${path}`
  if (!/^[a-z][a-z0-9-]{1,31}$/.test(key)) {
    addDiag(
      out,
      "ql.stage-key",
      where,
      "QualityLayer stage keys are lower-case kebab, 2 to 32 characters",
    )
  }
  checkReferences(context, ext, where)
  checkRunner(context, ext, where)
  const promptExt = stagePromptOf(model, stage).ext
  checkSectionPlace(context, ext, promptExt, where)
  componentSites.push(...sitesOf([ext.component], { expectedKinds: ["stage"], where }))
  if (typeof ext.page === "string" && ext.page !== NO_PAGE)
    checkPage(model, ext.page, { surface: ext.surface, path, promptExt }, out, componentSites)
  componentSites.push(...blockSites(ext, where))
  checkEdgeGates(context, stage, where)
}

/** One Plan, one Build and one Verify at most, and a single worker that writes the change. */
function checkBlueprint({ model, stages, out }: RuleContext): void {
  for (const surface of ["plan", "build", "verify"]) {
    if (stages.filter(({ stage }) => extensionOf(stage).surface === surface).length > 1) {
      addDiag(out, "ql.surface-count", "factory.yaml#/blueprint", `at most one ${surface} stage`)
    }
  }
  const writers = new Set(stages.filter(writesCandidate).map(({ stage }) => stage.worker))
  const named = [...writers].filter(isText)
  if (named.length > 1) {
    addDiag(
      out,
      "ql.single-writer",
      "factory.yaml#/blueprint",
      `only one worker may write to the candidate, found ${named.join(", ")}`,
    )
  }
  for (const worker of named) {
    if (extensionOf(model.workers[worker]?.frontmatter).readOnly !== true) continue
    addDiag(
      out,
      "ql.single-writer",
      `workers/${worker}/worker.md`,
      "a read-only worker cannot write",
    )
  }
}

function writesCandidate({ stage }: FlatStage): boolean {
  const { surface, session } = extensionOf(stage)
  return surface === "build" || recordOrEmpty(session).writes === "workspace"
}

export function checkStages(context: RuleContext): void {
  for (const stage of context.stages) checkStage(context, stage)
  checkBlueprint(context)
}
