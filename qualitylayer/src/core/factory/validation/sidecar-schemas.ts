// The schemas of the files beside factory.yaml: workers, automations, runners, webhooks, imports,
// stage prompts, scorers and benchmarks.
import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import { EXT, type Fields } from "../document-values.ts"
import { validateOfsSchema, validateQlDef } from "../schemas.ts"
import type { FrontmatterDocument, ParsedYamlDocument } from "../yaml-cst.ts"
import { addDiag } from "./diagnostics.ts"
import type { LoadedFactoryTree } from "./tree.ts"

type Sidecar = {
  file: string
  value: Fields | null
  parsed: ParsedYamlDocument | null | undefined
}

type SidecarRule = {
  sidecars: Sidecar[]
  ofsSchema: string
  /** The definition of its x-qualitylayer block; absent where no block is read. */
  extension?: string
  /** What to report when a QualityLayer factory's file has no such block. */
  missing?: { code: string; message: string }
}

const frontmatterSidecar = (file: string, doc: FrontmatterDocument): Sidecar => ({
  file,
  value: doc.frontmatter,
  parsed: doc.parsed,
})

const frontmatterSidecars = (
  documents: Record<string, FrontmatterDocument>,
  fileOf: (name: string) => string,
): Sidecar[] =>
  Object.entries(documents).map(([name, doc]) => frontmatterSidecar(fileOf(name), doc))

const yamlSidecars = (
  folder: string,
  values: Record<string, Fields | null>,
  parsed: Record<string, ParsedYamlDocument | null> | undefined,
): Sidecar[] =>
  Object.entries(values).map(([name, value]) => ({
    file: `${folder}/${name}.yaml`,
    value,
    parsed: parsed?.[name],
  }))

const sidecarRules = (model: LoadedFactoryTree): SidecarRule[] => [
  {
    sidecars: frontmatterSidecars(model.workers, (name) => `workers/${name}/worker.md`),
    ofsSchema: "worker.schema.json",
    extension: "worker",
    missing: {
      code: "ql.binding",
      message: "no x-qualitylayer.uses or pin: this machine cannot staff the worker",
    },
  },
  {
    sidecars: frontmatterSidecars(model.automations, (name) => `automations/${name}/automation.md`),
    ofsSchema: "automation.schema.json",
    extension: "automation",
  },
  {
    sidecars: yamlSidecars("runners", model.runners, model.runnersParsed),
    ofsSchema: "runner.schema.json",
    extension: "runner",
    missing: {
      code: "ql.runner",
      message: "no x-qualitylayer.type: a sandbox runner this local engine cannot provide",
    },
  },
  {
    sidecars: yamlSidecars("webhooks", model.webhooks, model.webhooksParsed),
    ofsSchema: "webhook.schema.json",
    extension: "webhook",
  },
  {
    sidecars: yamlSidecars("imports", model.imports, model.importsParsed),
    ofsSchema: "import.schema.json",
    extension: "importExt",
  },
]

/** OFS §3: scorers/<slug>/scorer.md and benchmarks/<suite>/{suite,tasks/*}.yaml. */
const evaluationRules = (model: LoadedFactoryTree): SidecarRule[] => [
  {
    sidecars: Object.values(model.scorers).map(({ file, doc }) => frontmatterSidecar(file, doc)),
    ofsSchema: "scorer.schema.json",
  },
  {
    sidecars: Object.values(model.benchmarkSuites).map((suite) => ({
      ...suite,
      parsed: suite.parsed,
    })),
    ofsSchema: "benchmark-suite.schema.json",
  },
  {
    sidecars: Object.values(model.benchmarkTasks).map((task) => ({ ...task, parsed: task.parsed })),
    ofsSchema: "benchmark-task.schema.json",
  },
]

function checkSidecar(
  { file, value, parsed }: Sidecar,
  { ofsSchema, extension, missing }: SidecarRule,
  isQualityLayer: boolean,
  out: FactoryDiagnostic[],
): void {
  if (value === null) return
  validateOfsSchema(ofsSchema, value, file, out, { parsed, basePath: [] })
  if (extension === undefined) return
  if (value[EXT] !== undefined)
    validateQlDef(extension, value[EXT], `${file}#/${EXT}`, out, { parsed, basePath: [EXT] })
  else if (missing && isQualityLayer) addDiag(out, missing.code, file, missing.message)
}

export function checkSidecars(
  model: LoadedFactoryTree,
  isQualityLayer: boolean,
  out: FactoryDiagnostic[],
): void {
  const run = (rules: readonly SidecarRule[]) => {
    for (const rule of rules)
      for (const sidecar of rule.sidecars) checkSidecar(sidecar, rule, isQualityLayer, out)
  }
  run(sidecarRules(model))
  for (const [file, { frontmatter, parsed }] of Object.entries(model.prompts)) {
    if (frontmatter !== null)
      validateQlDef("stagePromptFrontmatter", frontmatter, file, out, { parsed, basePath: [] })
  }
  run(evaluationRules(model))
}
