// `bun run check:models`: do the App Model and the Workflow model still describe the code? Fast, local, no network.
//
//   App Model   every preview page is in coverage.json; mapped App files exist; planned pages listed
//   Workflow    data.jsx's steps, approvals, files, exits and sections equal flow.ts, stages.ts, the schemas
//
// Prints a short drift report and exits 1 on a real mismatch. Planned pages and listed Workflow
// differences are reported, never failed.
//
//   bun run check:models                 the working copy
//   bun run check:models --index         what the next commit records (honours GIT_INDEX_FILE)
//   bun run check:models --only app      one model
//   bun run check:models --json          the findings as JSON
//   bun run check:models --report-only   always exit 0 (app:install prints it this way)

import { join } from "node:path"
import type { ModelName } from "./models/finding.ts"
import { formatReport } from "./models/finding.ts"
import { ALL_MODELS, runChecks } from "./models/run.ts"
import { dirTree, gitTree } from "./models/tree.ts"

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(name)
const value = (name: string) => {
  const at = args.indexOf(name)
  return at === -1 ? undefined : args[at + 1]
}
const repo = join(import.meta.dir, "..", "..")
const only = value("--only")
const scope = only
  ? (only.split(",").filter((name) => ALL_MODELS.includes(name as ModelName)) as ModelName[])
  : ALL_MODELS
if (only && scope.length === 0) {
  console.error(`check:models: --only takes ${ALL_MODELS.join(", ")}`)
  process.exit(2)
}
const tree = flag("--index") ? gitTree(repo, ":") : dirTree(repo)
const started = performance.now()
const findings = await runChecks(tree, scope)
const errors = findings.filter((finding) => finding.level === "error")

if (flag("--json")) console.log(JSON.stringify({ tree: tree.label, findings }, null, 2))
else {
  console.log(`Model drift report (${tree.label}, ${Math.round(performance.now() - started)} ms)`)
  console.log(formatReport(findings, scope))
  if (errors.length)
    console.log(
      `\n✖ ${errors.length} mismatch${errors.length === 1 ? "" : "es"}: change the model or the code so they agree (docs/agents/models.md).`,
    )
}
process.exit(errors.length && !flag("--report-only") ? 1 : 0)
