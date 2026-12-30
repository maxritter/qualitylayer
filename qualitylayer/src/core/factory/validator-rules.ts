// Complete TypeScript port of all 43+ OFS §5 and QualityLayer cross-file semantic rules
// from `factory-lint.mjs`, plus v3 component references and OFS §3 scorers/benchmarks checks.
import type { FactoryDiagnostic } from "../../factory-contracts.ts"
import type { ComponentReferenceSite } from "./components/expand.ts"
import { EXT, textOf } from "./document-values.ts"
import { isRecord, recordOrEmpty } from "./plain-record.ts"
import type { RuleContext } from "./validation/context.ts"
import { enrichDiagnostics } from "./validation/diagnostics.ts"
import { checkEnvironment } from "./validation/environment-rules.ts"
import { checkExtensionPlaces, checkFactoryYaml } from "./validation/factory-yaml-schema.ts"
import { checkGates } from "./validation/gate-rules.ts"
import { checkIcons } from "./validation/icon-rules.ts"
import { checkOfsRules, foremenOf } from "./validation/ofs-rules.ts"
import { checkParameters } from "./validation/parameter-rules.ts"
import { checkPlanSections } from "./validation/plan-section-rules.ts"
import { checkSidecars } from "./validation/sidecar-schemas.ts"
import { checkStages } from "./validation/stage-rules.ts"
import { collectScopes, type LoadedFactoryTree, stagesOf } from "./validation/tree.ts"
import { checkPullRequest, checkReviews, checkSuites } from "./validation/work-rules.ts"

function checkQualityLayerRules(context: RuleContext): void {
  checkParameters(context)
  checkSuites(context)
  checkReviews(context)
  checkEnvironment(context)
  checkPullRequest(context)
  checkStages(context)
  checkGates(context)
  checkPlanSections(context)
}

/** Validates OFS schemas, QL schemas, OFS §5 cross-file rules, QL cross-file rules, and collects component refs. */
export function runFactoryValidationRules(
  model: LoadedFactoryTree,
  out: FactoryDiagnostic[],
): { componentSites: ComponentReferenceSite[] } {
  const componentSites: ComponentReferenceSite[] = []
  const doc = model.factory
  if (!doc) return { componentSites }

  const firstOwn = out.length
  const root = doc[EXT]
  const scopes = collectScopes(doc.blueprint)
  const stages = stagesOf(scopes)
  const stageKeys = new Set(stages.map(({ key }) => key))
  const foremen = foremenOf(model)

  const readAt = checkFactoryYaml(model, doc, scopes, out)
  checkIcons(doc, "", out)
  checkExtensionPlaces(doc, readAt, out)
  checkSidecars(model, root !== undefined, out)
  checkOfsRules({ model, doc, scopes, stages, stageKeys, foremen, out })
  if (isRecord(root)) {
    checkQualityLayerRules({
      model,
      stages,
      stageKeys,
      foreman: foremen[0],
      root,
      params: recordOrEmpty(root.parameters),
      suites: recordOrEmpty(recordOrEmpty(root.checks).suites),
      reviews: recordOrEmpty(root.reviews),
      kind: textOf(root.kind) ?? "task",
      out,
      componentSites,
    })
  }
  enrichDiagnostics(model, out.slice(firstOwn))
  return { componentSites }
}
