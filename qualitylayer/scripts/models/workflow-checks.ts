import type { Tree } from "./tree.ts"

/** The schema a feature task's document of each step is validated against (core/docs/schema.ts › schemaName). */
const SCHEMA_OF: Record<string, string> = {
  plan: "plan",
  implement: "implement",
  verify: "verify",
}
/** The schema a bug's document is validated against, where the bug has its own. */
const BUG_SCHEMA_OF: Record<string, string> = {
  plan: "plan-bugfix",
}
/** Steps whose bug rows live in the feature's schema: the bug's rows only match what the feature rows leave. */
const BUG_IN_FEATURE_SCHEMA: string[] = []

const SHOW: Record<string, string> = { lead: "lead", fold: "lead-folded", detail: "detail" }
const WRITER: Record<string, string> = { agent: "agent", ql: "ql", help: "helpers" }
const FILES = ["people", "agents"] as const
export type FileKind = (typeof FILES)[number]
const FILE_NAME: Record<FileKind, string> = { people: "step file", agents: "agents' file" }

export type ModelSection = { h: string; w: string; s: string }
export type ModelRow = ModelSection & { file: FileKind }
export type ModelStep = {
  id: string
  name: string
  file: string
  approve: boolean
  approvedBy?: string | null
  approves?: string
  exit?: { event: string; to: string }
  people?: ModelSection[]
  agents?: ModelSection[]
  bug?: { people?: ModelSection[]; agents?: ModelSection[] }
}
export type SchemaSection = { heading: string; show: string; writer: string; file?: string }
export type WorkflowCode = {
  steps: { id: string; label: string }[]
  approval: readonly string[]
  names: Record<string, string>
  agentFileOf?: (role: string) => string
  transitions: Record<string, Record<string, unknown>>
}
export type RawIssue = { id: string; message: string }

/** A model row may stand for several headings ("First release · Launch") or for numbered slices. */
const expand = (rows: ModelRow[]) =>
  rows.flatMap((row) => row.h.split(" · ").map((heading) => ({ ...row, heading: heading.trim() })))
const same = (model: string, schema: string) =>
  model === schema || (/^Slice \d/.test(model) && /^Slice \d/.test(schema))
const withFile = (rows: ModelSection[] | undefined, file: FileKind): ModelRow[] =>
  (rows ?? []).map((row) => ({ ...row, file }))
const fileOf = (section: SchemaSection): FileKind =>
  section.file === "agents" ? "agents" : "people"

function compareRowWithSection(
  step: string,
  row: ReturnType<typeof expand>[number],
  section: SchemaSection,
  out: RawIssue[],
): void {
  if (SHOW[row.s] !== section.show)
    out.push({
      id: `workflow/${step}/${row.heading}/show`,
      message: `${step}: "${row.heading}" is ${row.s} in the model, ${section.show} in the schema`,
    })
  if (row.w !== "mixed" && WRITER[row.w] !== section.writer)
    out.push({
      id: `workflow/${step}/${row.heading}/writer`,
      message: `${step}: "${row.heading}" is written by ${row.w} in the model, ${section.writer} in the schema`,
    })
  if (row.file !== fileOf(section))
    out.push({
      id: `workflow/${step}/${row.heading}/file`,
      message: `${step}: "${row.heading}" is in the ${FILE_NAME[row.file]} in the model, the ${FILE_NAME[fileOf(section)]} in the schema`,
    })
}

function checkSectionOrder(
  step: string,
  rows: ReturnType<typeof expand>,
  schema: SchemaSection[],
  pairs: [number, number][],
  out: RawIssue[],
): void {
  // Order: within each file, the matched sections must follow the schema's order (file order = page order).
  for (const file of FILES) {
    const own = pairs.filter(([, k]) => fileOf(schema[k] as SchemaSection) === file)
    for (let n = 1; n < own.length; n++) {
      const [, previous] = own[n - 1] as [number, number]
      const [i, current] = own[n] as [number, number]
      if (current >= previous) continue
      const heading = (rows[i] as { heading: string }).heading
      out.push({
        id: `workflow/${step}/${heading}/order`,
        message: `${step}: "${heading}" comes earlier in the schema than in the model`,
      })
    }
  }
}

/**
 * `variant` holds the rows of a variant the model draws separately (a bug's Discuss, whose schema is the
 * feature's): a schema section only that variant uses is matched there, without an order check.
 */
export function compareSections(
  step: string,
  model: ModelRow[],
  schema: SchemaSection[],
  variant: ModelRow[] = [],
): RawIssue[] {
  const out: RawIssue[] = []
  const rows = expand(model)
  const variantRows = expand(variant)
  const matchedSchema = new Set<number>()
  const pairs: [number, number][] = []
  rows.forEach((row, i) => {
    const j = schema.findIndex(
      (section, k) => !matchedSchema.has(k) && same(row.heading, section.heading),
    )
    if (j === -1) {
      out.push({
        id: `workflow/${step}/${row.heading}/only-in-model`,
        message: `${step}: the model shows the section "${row.heading}", which its schema does not have`,
      })
      return
    }
    matchedSchema.add(j)
    pairs.push([i, j])
    compareRowWithSection(step, row, schema[j] as SchemaSection, out)
  })
  schema.forEach((section, k) => {
    if (matchedSchema.has(k)) return
    const inVariant = variantRows.find((row) => same(row.heading, section.heading))
    if (inVariant) compareRowWithSection(step, inVariant, section, out)
    else
      out.push({
        id: `workflow/${step}/${section.heading}/only-in-schema`,
        message: `${step}: the schema has the section "${section.heading}", which the model does not show`,
      })
  })
  checkSectionOrder(step, rows, schema, pairs, out)
  return out
}

function readSchema(
  tree: Tree,
  schemasDir: string,
  stepId: string,
  name: string,
  raw: RawIssue[],
): SchemaSection[] | undefined {
  const text = tree.read(`${schemasDir}${name}.json`)
  if (text === undefined) {
    raw.push({
      id: `workflow/${stepId}/schema`,
      message: `${schemasDir}${name}.json cannot be read`,
    })
    return undefined
  }
  return (JSON.parse(text) as { sections?: SchemaSection[] }).sections ?? []
}

function checkStepMetadata(step: ModelStep, code: WorkflowCode, raw: RawIssue[]): void {
  const flow = code.steps.find((item) => item.id === step.id)
  if (flow && flow.label !== step.name)
    raw.push({
      id: `workflow/${step.id}/name`,
      message: `${step.id} is "${step.name}" in the model, "${flow.label}" in core/flow.ts`,
    })
  const approves = code.approval.includes(step.id)
  if (Boolean(step.approve) !== approves)
    raw.push({
      id: `workflow/${step.id}/approve`,
      message: `${step.name}: the model says ${step.approve ? "the person approves" : "no approval"}, the workflow says ${approves ? "it is approved" : "it is not"}`,
    })
  const file = code.names[step.id]
  if (file !== undefined && file !== step.file)
    raw.push({
      id: `workflow/${step.id}/file`,
      message: `${step.name}'s document is ${step.file} in the model, ${file} in core/docs/names.ts`,
    })
  if (code.agentFileOf && file !== undefined) {
    const agentFile = code.agentFileOf(step.id)
    if (agentFile !== `agents/${step.file}`)
      raw.push({
        id: `workflow/${step.id}/agent-file`,
        message: `${step.name}'s agents' file is agents/${step.file} in the model, ${agentFile} in core/docs/names.ts`,
      })
  }
  if (!step.exit) return
  const target = code.transitions[step.id]?.[step.exit.event]
  const wanted = step.exit.to.toLowerCase()
  if (target === undefined)
    raw.push({
      id: `workflow/${step.id}/exit`,
      message: `${step.name} exits on ${step.exit.event} in the model; core/task/stages.ts has no such transition from ${step.id}`,
    })
  else if (typeof target === "string" && target !== wanted)
    raw.push({
      id: `workflow/${step.id}/exit`,
      message: `${step.name}'s ${step.exit.event} leads to ${step.exit.to} in the model, to ${target} in core/task/stages.ts`,
    })
}

export function checkWorkflowStep(
  tree: Tree,
  schemasDir: string,
  step: ModelStep,
  code: WorkflowCode,
  raw: RawIssue[],
): void {
  checkStepMetadata(step, code, raw)
  const schemaName = SCHEMA_OF[step.id]
  if (schemaName && (step.people || step.agents)) {
    const schema = readSchema(tree, schemasDir, step.id, schemaName, raw)
    if (schema) {
      const rows = [...withFile(step.people, "people"), ...withFile(step.agents, "agents")]
      const bugRows = [
        ...withFile(step.bug?.people, "people"),
        ...withFile(step.bug?.agents, "agents"),
      ]
      raw.push(
        ...compareSections(
          step.id,
          rows,
          schema,
          BUG_IN_FEATURE_SCHEMA.includes(step.id) ? bugRows : [],
        ),
      )
    }
  }
  const bugSchemaName = BUG_SCHEMA_OF[step.id]
  if (!bugSchemaName || !step.bug) return
  const schema = readSchema(tree, schemasDir, step.id, bugSchemaName, raw)
  if (schema)
    raw.push(
      ...compareSections(
        `${step.id}/bug`,
        [...withFile(step.bug.people, "people"), ...withFile(step.bug.agents, "agents")],
        schema,
      ),
    )
}
