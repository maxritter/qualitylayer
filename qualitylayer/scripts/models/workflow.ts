// The Workflow model (artifacts/app/workflow/model.json and its pages) against the code that runs the steps:
//   steps     ids, names and order equal FLOW_STEPS in src/core/flow.ts
//   approve   true exactly for APPROVAL_STEPS
//   file      each step's file equals NAMES in src/core/docs/names.ts, and its agents' file agentFileOf
//   exit      each step's exit event leads to the step it names in src/core/task/stages.ts
//   sections  each step's sections (heading, order, file, where it shows, who writes it) equal its schema
//             in src/workflow/schemas; a step the model draws for a bug is compared with its bug schema
// A step's `people` sections are in NN-step.md and its `agents` sections in agents/NN-step.md; the
// schema's `file` says which file a section is written in.
//
// Phase texts have no structured counterpart in the model; the commit guard pairs their changes with
// a Workflow model change instead. A difference the model lists in model.json under `proposed` (the
// model is ahead of the code, with the slice that removes it) is reported as planned, not failed. The
// model's coverage.json maps each step page to the App source that will draw it; see app-coverage.ts.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  checkCoverage,
  modelPages,
  WORKFLOW_COVERAGE,
  WORKFLOW_MODEL,
  WORKFLOW_SPEC,
} from "./app-coverage.ts"
import type { Finding } from "./finding.ts"
import type { Tree } from "./tree.ts"
import {
  checkWorkflowStep,
  type ModelStep,
  type RawIssue,
  type WorkflowCode,
} from "./workflow-checks.ts"

export { WORKFLOW_COVERAGE, WORKFLOW_MODEL }
export const WORKFLOW_DATA = `${WORKFLOW_MODEL}model.json`
export const FLOW = "qualitylayer/src/core/flow.ts"
export const STAGES = "qualitylayer/src/core/task/stages.ts"
export const NAMES = "qualitylayer/src/core/docs/names.ts"
export const SCHEMAS = "qualitylayer/src/workflow/schemas/"
export const PHASES = "qualitylayer/src/workflow/phases/"

/** One difference between the model and today's code that the model lists as coming: the finding id, its slice, a note. */
type Proposed = { id: string; slice?: string; note?: string }
type Model = { steps: ModelStep[]; proposed: Proposed[] }

export function readModel(text: string | undefined): Model | string {
  if (text === undefined) return "model.json is missing"
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return `model.json is not valid JSON (${(error as Error).message})`
  }
  const model = raw as { steps?: unknown; proposed?: unknown }
  if (!Array.isArray(model?.steps)) return "model.json has no steps list"
  const proposed = model.proposed === undefined ? [] : model.proposed
  if (!Array.isArray(proposed)) return "model.json's proposed is not a list"
  return { steps: model.steps as ModelStep[], proposed: proposed as Proposed[] }
}

/** Imports the code's step tables from the tree's own copies, so the index is read as committed. */
async function readCode(tree: Tree): Promise<WorkflowCode | string> {
  const dir = mkdtempSync(join(tmpdir(), "ql-model-workflow-"))
  try {
    // Every file is written before the first import: Bun's resolver caches the folder's listing.
    for (const [path, name] of [
      [FLOW, "flow.ts"],
      [STAGES, "stages.ts"],
      [NAMES, "names.ts"],
    ] as const) {
      const text = tree.read(path)
      if (text === undefined) throw new Error(`${path} cannot be read`)
      writeFileSync(join(dir, name), text)
    }
    const [flow, stages, names] = await Promise.all(
      ["flow.ts", "stages.ts", "names.ts"].map((name) => import(join(dir, name))),
    )
    return {
      steps: flow.FLOW_STEPS,
      // The person approves the Plan before any code, and the change before it ships.
      approval: ["plan", "verify"],
      names: names.NAMES,
      agentFileOf: typeof names.agentFileOf === "function" ? names.agentFileOf : undefined,
      transitions: stages.transitions,
    }
  } catch (error) {
    return (error as Error).message
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function classifyWorkflowFindings(
  raw: RawIssue[],
  proposed: Proposed[],
  err: (id: string, message: string) => Finding,
): Finding[] {
  const findings: Finding[] = raw.map((item) => {
    const listed = proposed.find((entry) => entry.id === item.id)
    if (!listed) return err(item.id, item.message)
    return {
      model: "workflow",
      level: "planned",
      id: item.id,
      message: `${item.message} (${listed.slice ? `${listed.slice}: ` : ""}${listed.note ?? "the model is ahead of the code"})`,
    }
  })
  for (const entry of proposed)
    if (!raw.some((item) => item.id === entry.id))
      findings.push({
        model: "workflow",
        level: "warn",
        id: `workflow/stale-proposed/${entry.id}`,
        message: `${WORKFLOW_DATA} proposes ${entry.id}, which no longer differs`,
        fix: "remove the entry",
      })
  return findings
}

export async function checkWorkflow(tree: Tree): Promise<Finding[]> {
  const fix = `change ${WORKFLOW_DATA} to match the code (or the code to match the model), or list the difference under "proposed" in it with its slice`
  const err = (id: string, message: string): Finding => ({
    model: "workflow",
    level: "error",
    id,
    message,
    fix,
  })
  const model = readModel(tree.read(WORKFLOW_DATA))
  if (typeof model === "string") return [err("workflow/data", model)]
  const code = await readCode(tree)
  if (typeof code === "string") return [err("workflow/code", code)]
  const raw: RawIssue[] = []
  const modelIds = model.steps.map((step) => step.id).join(" → ")
  const codeIds = code.steps.map((step) => step.id).join(" → ")
  if (modelIds !== codeIds)
    raw.push({
      id: "workflow/steps",
      message: `the model's steps are ${modelIds}; core/flow.ts has ${codeIds}`,
    })
  for (const step of model.steps) checkWorkflowStep(tree, SCHEMAS, step, code, raw)
  const findings = classifyWorkflowFindings(raw, model.proposed, err)
  // The step pages' coverage: each page lists the App source that draws it (planned until it lands).
  // Skipped for a tree with neither (a commit from before the model had pages).
  if (tree.read(WORKFLOW_COVERAGE) !== undefined || modelPages(tree, WORKFLOW_MODEL).length > 0)
    findings.push(...checkCoverage(tree, WORKFLOW_SPEC))
  return findings
}
