import type { Finding } from "./finding.ts"
import type { Block, Change, JudgeCommitOptions } from "./guard.ts"
import type { Tree } from "./tree.ts"
import { checkWorkflow, FLOW, NAMES, PHASES, SCHEMAS, STAGES, WORKFLOW_MODEL } from "./workflow.ts"

export { checkAppGuardRule } from "./guard-app.ts"

export const TRAILER = "Model: none (<why>)"
export const UPDATED_IN = "Model: updated in <commit>"
const WORKFLOW_CODE = [FLOW, STAGES, NAMES]

export type GuardContext = {
  changes: Change[]
  paths: string[]
  staged: Set<string>
  index: Tree
  head: Tree
  options: JudgeCommitOptions
  blocks: Block[]
  notes: string[]
}

const fromFindings = (rule: Block["rule"], findings: Finding[]): Block[] =>
  findings
    .filter((finding) => finding.level === "error")
    .map((finding) => ({ rule, message: finding.message, fix: finding.fix ?? "" }))

export function addWholeFindings(
  ctx: GuardContext,
  rule: Block["rule"],
  findings: Finding[],
): void {
  if (!ctx.options.pairingOnly) ctx.blocks.push(...fromFindings(rule, findings))
}

export function touchesModel(ctx: GuardContext, prefix: string): boolean {
  return [...ctx.staged].some((path) => path.startsWith(prefix))
}

export function stagedHere(ctx: GuardContext, prefix: string): boolean {
  return ctx.paths.some((path) => path.startsWith(prefix))
}

export async function checkWorkflowGuardRule(ctx: GuardContext): Promise<void> {
  const workflowCode = ctx.paths.filter(
    (path) => path.startsWith(PHASES) || path.startsWith(SCHEMAS) || WORKFLOW_CODE.includes(path),
  )
  if (!workflowCode.length && !stagedHere(ctx, WORKFLOW_MODEL)) return
  if (workflowCode.length && !touchesModel(ctx, WORKFLOW_MODEL))
    ctx.blocks.push({
      rule: "workflow",
      message: `this commit changes the workflow (${workflowCode.slice(0, 4).join(", ")}${workflowCode.length > 4 ? `, and ${workflowCode.length - 4} more` : ""}) but not the Workflow artifact`,
      fix: `change the Workflow artifact first (${WORKFLOW_MODEL}model.json: steps, sections and their order, what the person is asked or approves; or a step page) and stage it (or name an earlier model commit with \`${UPDATED_IN}\`); if the steps, the sections and what the person sees and does are unchanged, add the line \`${TRAILER}\``,
    })
  if (!ctx.options.pairingOnly) addWholeFindings(ctx, "workflow", await checkWorkflow(ctx.index))
}
