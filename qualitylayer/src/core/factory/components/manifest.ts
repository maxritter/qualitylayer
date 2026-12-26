// Component manifest loader & strict validator (QL Component Protocol v1.0.0).
// Reads component.yaml with its sidecar files (sidecar-files.ts), its command (command-body.ts),
// and its RenderNode tree or Tier 2 view (render-spec.ts).
import type {
  CatalogKind,
  ComponentCapability,
  ComponentDataSource,
  ComponentDescriptor,
  ComponentOrigin,
  ComponentRef,
  ComponentRenderSpec,
  ComponentTrustState,
  FactoryDiagnostic,
  FactoryGitVisibility,
} from "../../../factory-contracts.ts"
import { fieldsOfType, isRecord, recordOrEmpty, stringOr } from "../plain-record.ts"
import { validateQlSchemaFile } from "../schemas.ts"
import { parseYamlCst } from "../yaml-cst.ts"
import {
  commandReferenceProblems,
  type ParsedComponentCommand,
  parseManifestCommand,
} from "./command-body.ts"
import { computeRecordTreeDigest, type RawTreeFile } from "./digest.ts"
import { fileProblem, type ManifestSource, manifestProblem } from "./manifest-source.ts"
import { parseParameterDefs } from "./parameters.ts"
import { parseComponentRender } from "./render-spec.ts"
import { checkExampleResult, checkRequiredFiles, readDataSidecars } from "./sidecar-files.ts"

export { type ParsedComponentCommand, parseDurationSeconds } from "./command-body.ts"
export { parseParameterDefs } from "./parameters.ts"

export type ParsedComponent = {
  descriptor: ComponentDescriptor
  renderSpec: ComponentRenderSpec | null
  command: ParsedComponentCommand | null
  example: unknown | null
  dataSchema: unknown | null
  planBlock?: {
    after?: string
    before?: string
    hint?: string
    taskTypes?: readonly ("feature" | "bugfix")[]
  }
  engineId?: string
  rawFiles: Record<string, RawTreeFile>
}

type ComponentTreeInput = {
  ref: ComponentRef
  origin: ComponentOrigin
  folderName: string
  relDir: string | null
  rawFiles: Record<string, RawTreeFile>
  trust?: ComponentTrustState
  gitShareState?: FactoryGitVisibility["overall"]
  usedBy?: readonly string[]
}

function componentWithoutManifest(input: ComponentTreeInput, digest: string): ParsedComponent {
  return {
    descriptor: {
      ref: input.ref,
      origin: input.origin,
      kind: "plan-block",
      name: input.folderName,
      version: "0.0.0",
      title: input.folderName,
      license: "UNLICENSED",
      relDir: input.relDir,
      digest,
      capabilities: [],
      trust: input.trust ?? (input.origin === "builtin" ? "builtin" : "unresolved"),
      params: {},
      usedBy: input.usedBy ?? [],
      gitShareState: input.gitShareState ?? "unknown",
      valid: false,
      diagnostics: [
        fileProblem(
          "component.yaml",
          "ql.component.manifest-missing",
          "Missing component.yaml manifest",
        ),
      ],
    },
    renderSpec: null,
    command: null,
    example: null,
    dataSchema: null,
    rawFiles: input.rawFiles,
  }
}

function readManifest(content: string, rawFiles: ComponentTreeInput["rawFiles"]): ManifestSource {
  const diagnostics: FactoryDiagnostic[] = []
  const parsedYaml = parseYamlCst(content, "component.yaml", diagnostics)
  const manifest = recordOrEmpty(parsedYaml.value)
  if (parsedYaml.value !== null) {
    validateQlSchemaFile("component.schema.json", manifest, "component.yaml", diagnostics, {
      parsed: parsedYaml,
      basePath: [],
    })
  }
  return { manifest, parsedYaml, rawFiles, diagnostics }
}

function checkIdentity(source: ManifestSource, input: ComponentTreeInput): void {
  const { manifest, diagnostics } = source
  if (typeof manifest.name === "string" && manifest.name !== input.folderName) {
    diagnostics.push(
      manifestProblem(source, {
        at: ["name"],
        code: "ql.component.name-mismatch",
        message: `Manifest name "${manifest.name}" must match folder name "${input.folderName}"`,
        hint: `Set \`name: ${input.folderName}\` in component.yaml or rename the component folder to "${manifest.name}".`,
      }),
    )
  }

  // Non-builtin components may not declare internal native `engine` bindings.
  if (input.origin !== "builtin" && typeof manifest.engine === "string") {
    diagnostics.push(
      manifestProblem(source, {
        at: ["engine"],
        code: "ql.component.engine-builtin-only",
        message: "Only built-in ql/* components may declare native engine bindings",
        hint: "Remove `engine:` and provide a command or prompt-based implementation instead.",
      }),
    )
  }
}

const PROMPT_FILES = ["prompt.md", "brief.md", "SKILL.md"]

function capabilitiesOf(
  rawFiles: ComponentTreeInput["rawFiles"],
  renderSpec: ComponentRenderSpec | null,
  command: ParsedComponentCommand | null,
): ComponentCapability[] {
  const capabilities: ComponentCapability[] = []
  if (renderSpec?.tier === 2) capabilities.push("view")
  if (command !== null) capabilities.push("commands")
  if (PROMPT_FILES.some((file) => rawFiles[file])) capabilities.push("prompt")
  return capabilities
}

function defaultTrust(
  origin: ComponentOrigin,
  capabilities: readonly ComponentCapability[],
): ComponentTrustState {
  if (origin === "builtin") return "builtin"
  const runsCode = capabilities.includes("commands") || capabilities.includes("view")
  return runsCode ? "needs-consent" : "allowed"
}

function parsePlanBlock(raw: unknown): Pick<ParsedComponent, "planBlock"> {
  if (!isRecord(raw)) return {}
  return {
    planBlock: {
      ...fieldsOfType(raw, "string", ["after", "before", "hint"]),
      ...(Array.isArray(raw.taskTypes)
        ? { taskTypes: raw.taskTypes as ("feature" | "bugfix")[] }
        : {}),
    },
  }
}

export function validateComponentTree(input: ComponentTreeInput): ParsedComponent {
  const digest = computeRecordTreeDigest(input.rawFiles)
  const manifestFile = input.rawFiles["component.yaml"]
  if (!manifestFile) return componentWithoutManifest(input, digest)

  const source = readManifest(manifestFile.content, input.rawFiles)
  const { manifest, diagnostics } = source
  const kind = stringOr(manifest.kind, "plan-block") as CatalogKind
  checkIdentity(source, input)
  const { dataSchema, example } = readDataSidecars(source)
  checkExampleResult(source)
  checkRequiredFiles(source, kind)
  const render = parseComponentRender(source, example)
  const command = parseManifestCommand(manifest)
  if (command !== null) diagnostics.push(...commandReferenceProblems(source, command))

  const renderSpec = render?.spec ?? null
  const capabilities = capabilitiesOf(input.rawFiles, renderSpec, command)
  const dataSource = recordOrEmpty(manifest.data).source
  const name = stringOr(manifest.name, input.folderName)

  const descriptor: ComponentDescriptor = {
    ref: input.ref,
    origin: input.origin,
    kind,
    name,
    version: stringOr(manifest.version, "0.0.0"),
    title: stringOr(manifest.title, name),
    ...fieldsOfType(manifest, "string", ["description", "icon", "preview"]),
    license: stringOr(manifest.license, "UNLICENSED"),
    relDir: input.relDir,
    digest,
    capabilities,
    trust: input.trust ?? defaultTrust(input.origin, capabilities),
    ...(render ? { render: render.summary } : {}),
    ...(typeof dataSource === "string" && dataSource !== ""
      ? { dataSource: dataSource as ComponentDataSource }
      : {}),
    params: parseParameterDefs(manifest.params),
    usedBy: input.usedBy ?? [],
    gitShareState: input.gitShareState ?? (input.origin === "builtin" ? "committed" : "unknown"),
    valid: !diagnostics.some((d) => d.severity === "error"),
    diagnostics,
  }

  return {
    descriptor,
    renderSpec,
    command,
    example,
    dataSchema,
    ...parsePlanBlock(manifest.planBlock),
    ...(typeof manifest.engine === "string" ? { engineId: manifest.engine } : {}),
    rawFiles: input.rawFiles,
  }
}
