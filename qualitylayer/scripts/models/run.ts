// Runs the model checks against one tree and returns their findings.

import { checkAppCoverage } from "./app-coverage.ts"
import { checkDemoUrls } from "./demo-urls.ts"
import type { Finding, ModelName } from "./finding.ts"
import type { Tree } from "./tree.ts"
import { checkWorkflow } from "./workflow.ts"

export const ALL_MODELS: ModelName[] = ["app", "workflow"]

export async function runChecks(tree: Tree, scope: ModelName[] = ALL_MODELS): Promise<Finding[]> {
  const findings: Finding[] = []
  if (scope.includes("app")) findings.push(...checkAppCoverage(tree), ...checkDemoUrls(tree))
  if (scope.includes("workflow")) findings.push(...(await checkWorkflow(tree)))
  return findings
}
