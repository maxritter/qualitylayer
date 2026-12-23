import { readFile } from "node:fs/promises"
import { join } from "node:path"
import {
  PLAN_MARKDOWN_FORMATS,
  QL_CHECK_RESULT_FORMAT,
  QL_COMPONENT_PROTOCOL,
  QL_FACTORY_PROFILE,
} from "../../src/factory-contracts.ts"
import {
  COMPONENTS_ROOT,
  type ComponentCatalog,
  componentIndex,
  generateComponentCatalog,
  INDEX_FILE,
  PACKAGE_ROOT,
  serializeIndex,
} from "./factory-components.ts"

const files = ["tests/components/catalog.test.ts"]

const ALLOWED_KINDS = new Set([
  "plan-block",
  "stage",
  "check",
  "review",
  "skill",
  "blueprint",
  "build-block",
  "verify-block",
])
const TIER1_PRIMITIVES = new Set([
  ...PLAN_MARKDOWN_FORMATS,
  "cards",
  "checklist",
  "diff",
  "metrics-strip",
  "diagram",
  "callout",
  "tabs",
])
const FORBIDDEN_CMD =
  /--dangerously-skip-permissions|--dangerously-bypass-approvals-and-sandbox|danger-full-access|bypassPermissions|--yolo\b|--always-approve|--allow-all\b|--auto-approve|--approval-mode[= ]yolo|git\s+push|git\s+commit|git\s+merge/
const REMOTE_REF = /^(?:https?|file):/i
const EXTERNAL_VIEW_URL =
  /<(?:script|iframe|embed|object)\b[^>]*\bsrc\s*=\s*["']?https?:|<link\b[^>]*\bhref\s*=\s*["']?https?:|@import\s+(?:url\s*\(\s*)?["']?https?:/i
const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$/
const POINTER = /^(\/([^/~]|~[01])*)*$/
const MAX_SCHEMA_BYTES = 64 * 1024
const MAX_VIEW_BYTES = 512 * 1024

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function hasRemoteRef(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasRemoteRef)
  if (!isRecord(value)) return false
  for (const [key, inner] of Object.entries(value)) {
    if ((key === "$ref" || key === "$dynamicRef") && typeof inner === "string") {
      if (REMOTE_REF.test(inner.trim())) return true
    } else if (hasRemoteRef(inner)) {
      return true
    }
  }
  return false
}

function pointerValue(data: unknown, pointer: string): { found: boolean; value: unknown } {
  if (pointer === "") return { found: true, value: data }
  if (!pointer.startsWith("/")) return { found: false, value: undefined }
  let current: unknown = data
  for (const raw of pointer.slice(1).split("/")) {
    const token = raw.replace(/~1/g, "/").replace(/~0/g, "~")
    if (Array.isArray(current)) {
      const idx = Number(token)
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length)
        return { found: false, value: undefined }
      current = current[idx]
    } else if (isRecord(current) && Object.hasOwn(current, token)) {
      current = current[token]
    } else {
      return { found: false, value: undefined }
    }
  }
  return { found: true, value: current }
}

/** One component folder under lint: its files by catalog path, and where its errors go. */
type Lint = { dir: string; byPath: ReadonlyMap<string, string>; errors: string[] }

/** The parsed example.json, when the component has a readable one. */
type Example = { data: unknown } | null

function recordOf(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null
}

function lintNodePointers(node: Record<string, unknown>, loc: string, example: Example): string[] {
  const errors: string[] = []
  if (typeof node.from === "string") {
    if (!POINTER.test(node.from)) errors.push(`${loc}: invalid JSON pointer ${node.from}`)
    else if (example && !pointerValue(example.data, node.from).found)
      errors.push(`${loc}: pointer ${node.from} not found in example.json`)
  }
  if (typeof node.when === "string" && !POINTER.test(node.when)) {
    errors.push(`${loc}: invalid when JSON pointer ${node.when}`)
  }
  return errors
}

function lintRenderNode(node: unknown, loc: string, example: Example): string[] {
  if (!isRecord(node) || typeof node.as !== "string" || !TIER1_PRIMITIVES.has(node.as)) {
    return [`${loc}: invalid Tier 1 primitive`]
  }
  const errors = lintNodePointers(node, loc, example)
  if (node.as === "fold") {
    errors.push(...lintRenderTree(node.children, `${loc}.children`, example))
  } else if (node.as === "tabs" && Array.isArray(node.tabs)) {
    for (const [idx, tab] of node.tabs.entries()) {
      if (isRecord(tab))
        errors.push(...lintRenderTree(tab.children, `${loc}.tabs[${idx}].children`, example))
    }
  }
  return errors
}

function lintRenderTree(tree: unknown, where: string, example: Example): string[] {
  if (!Array.isArray(tree) || tree.length === 0) {
    return [`${where}: render tree must be a non-empty array`]
  }
  return tree.flatMap((node, idx) => lintRenderNode(node, `${where}[${idx}]`, example))
}

function parseYamlSafe(text: string, path: string, errors: string[]): unknown {
  try {
    return Bun.YAML.parse(text)
  } catch (cause) {
    errors.push(
      `${path}: YAML parse error: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
    return null
  }
}

/** The error for a `{ file: … }` reference whose file the component does not carry. */
function missingFile({ dir, byPath }: Lint, reference: unknown, what: string): string[] {
  const file = recordOf(reference)?.file
  if (typeof file !== "string" || byPath.has(`${dir}/${file}`)) return []
  return [`${dir}/factory.yaml: ${what} missing (${file})`]
}

function lintBlueprintStage(lint: Lint, key: string, stage: Record<string, unknown>): string[] {
  const { dir, byPath } = lint
  const errors = missingFile(lint, stage.prompt, `stage ${key} prompt file`)
  if (typeof stage.worker === "string" && !byPath.has(`${dir}/workers/${stage.worker}/worker.md`)) {
    errors.push(`${dir}/factory.yaml: stage ${key} worker missing (${stage.worker})`)
  }
  return errors
}

function lintBlueprint(lint: Lint): void {
  const { dir, byPath, errors } = lint
  const factoryText = byPath.get(`${dir}/factory.yaml`)
  if (factoryText === undefined) {
    errors.push(`${dir}: blueprint missing factory.yaml`)
    return
  }
  const parsed = parseYamlSafe(factoryText, `${dir}/factory.yaml`, errors)
  if (!isRecord(parsed)) {
    errors.push(`${dir}/factory.yaml: must parse as an object`)
    return
  }
  if (parsed.schemaVersion !== "0.2.0") {
    errors.push(`${dir}/factory.yaml: schemaVersion must be "0.2.0"`)
  }
  const xql = recordOf(parsed["x-qualitylayer"])
  if (xql?.profile !== QL_FACTORY_PROFILE) {
    errors.push(`${dir}/factory.yaml: x-qualitylayer.profile must be ${QL_FACTORY_PROFILE}`)
  }
  const stages = recordOf(recordOf(parsed.blueprint)?.stages) ?? {}
  for (const [key, stage] of Object.entries(stages)) {
    if (isRecord(stage)) errors.push(...lintBlueprintStage(lint, key, stage))
  }
  for (const [id, review] of Object.entries(recordOf(xql?.reviews) ?? {})) {
    errors.push(...missingFile(lint, recordOf(review)?.brief, `review ${id} brief`))
  }
}

function lintView({ dir, byPath, errors }: Lint): void {
  const view = byPath.get(`${dir}/view.html`)
  if (view === undefined) {
    errors.push(`${dir}: Tier 2 component missing view.html`)
    return
  }
  if (Buffer.byteLength(view) > MAX_VIEW_BYTES)
    errors.push(`${dir}/view.html: exceeds ${MAX_VIEW_BYTES} byte limit`)
  if (EXTERNAL_VIEW_URL.test(view))
    errors.push(`${dir}/view.html: external http/https resource references are forbidden`)
}

function lintManifestRender(lint: Lint, parsed: Record<string, unknown>, example: Example): void {
  const { dir, errors } = lint
  const render = recordOf(parsed.render)
  if (!render) return
  if (typeof recordOf(parsed.data)?.source !== "string") {
    errors.push(`${dir}/component.yaml: render requires data.source`)
  }
  if (render.tier === 1) {
    errors.push(...lintRenderTree(render.tree, `${dir}/component.yaml#render.tree`, example))
  } else if (render.tier === 2) {
    const where = `${dir}/component.yaml#render.fallback`
    errors.push(...lintRenderTree(render.fallback, where, example))
    lintView(lint)
  } else {
    errors.push(`${dir}/component.yaml: render.tier must be 1 or 2`)
  }
}

function lintManifestCommands({ dir, errors }: Lint, parsed: Record<string, unknown>): void {
  const commands = {
    "check.run": recordOf(parsed.check)?.run,
    "review.command.run": recordOf(recordOf(parsed.review)?.command)?.run,
  }
  for (const [name, run] of Object.entries(commands)) {
    if (typeof run === "string" && FORBIDDEN_CMD.test(run))
      errors.push(`${dir}/component.yaml: ${name} contains forbidden bypass or git write command`)
  }
}

/** The file's JSON, or null with an error when it does not parse. */
function parseJsonSafe(text: string, path: string, errors: string[]): { data: unknown } | null {
  try {
    return { data: JSON.parse(text) as unknown }
  } catch {
    errors.push(`${path}: invalid JSON`)
    return null
  }
}

/** Checks data.schema.json and hands back the example it requires. */
function lintDataSchema({ dir, byPath, errors }: Lint): Example {
  const schemaText = byPath.get(`${dir}/data.schema.json`)
  if (schemaText === undefined) return null
  if (Buffer.byteLength(schemaText) > MAX_SCHEMA_BYTES)
    errors.push(`${dir}/data.schema.json: exceeds ${MAX_SCHEMA_BYTES} byte limit`)
  const schema = parseJsonSafe(schemaText, `${dir}/data.schema.json`, errors)
  if (hasRemoteRef(schema?.data)) errors.push(`${dir}/data.schema.json: remote $ref is forbidden`)
  const exampleText = byPath.get(`${dir}/example.json`)
  if (exampleText === undefined) {
    errors.push(`${dir}: data.schema.json requires example.json`)
    return null
  }
  return parseJsonSafe(exampleText, `${dir}/example.json`, errors)
}

function lintExampleResult({ dir, byPath, errors }: Lint): void {
  const text = byPath.get(`${dir}/example-result.json`)
  if (text === undefined) return
  const parsed = parseJsonSafe(text, `${dir}/example-result.json`, errors)
  if (parsed === null) return
  const result = recordOf(parsed.data)
  if (result?.format !== QL_CHECK_RESULT_FORMAT || !Array.isArray(result.findings))
    errors.push(`${dir}/example-result.json: invalid ${QL_CHECK_RESULT_FORMAT} fixture`)
}

const REQUIRED_FILES: ReadonlyMap<string, readonly string[]> = new Map([
  ["stage", ["stage.yaml", "prompt.md"]],
  ["skill", ["SKILL.md"]],
])

function lintRequiredFiles({ dir, byPath, errors }: Lint, kind: string): void {
  for (const file of REQUIRED_FILES.get(kind) ?? []) {
    if (!byPath.has(`${dir}/${file}`)) errors.push(`${dir}: ${kind} component missing ${file}`)
  }
}

function lintManifestHeader(parsed: Record<string, unknown>, path: string, folder: string) {
  const errors: string[] = []
  if (parsed.protocol !== QL_COMPONENT_PROTOCOL)
    errors.push(`${path}: protocol must be ${QL_COMPONENT_PROTOCOL}`)
  if (typeof parsed.kind !== "string" || !ALLOWED_KINDS.has(parsed.kind))
    errors.push(`${path}: invalid kind ${String(parsed.kind)}`)
  if (parsed.name !== folder)
    errors.push(`${path}: name (${String(parsed.name)}) must match folder (${folder})`)
  if (typeof parsed.version !== "string" || !SEMVER.test(parsed.version))
    errors.push(`${path}: invalid semver version`)
  if (parsed.license !== "Apache-2.0") errors.push(`${path}: license must be Apache-2.0`)
  const compat = recordOf(parsed.compat)
  if (compat?.ofs !== "0.2.0" || compat.qlProfile !== QL_FACTORY_PROFILE)
    errors.push(`${path}: compat must declare ofs "0.2.0" and qlProfile 1`)
  return errors
}

/** Keyless semantic lint across all manifests, schemas, examples, and blueprints in the catalog. */
export function lintCatalogSemantics(catalog: ComponentCatalog): string[] {
  const errors: string[] = []
  const byPath = new Map(catalog.files.map((file) => [file.path, file.text]))
  for (const file of catalog.files) {
    if (!file.path.endsWith("/component.yaml")) continue
    const dir = file.path.slice(0, -"/component.yaml".length)
    const parsed = parseYamlSafe(file.text, file.path, errors)
    if (!isRecord(parsed)) {
      errors.push(`${file.path}: must parse as a YAML mapping`)
      continue
    }
    const lint: Lint = { dir, byPath, errors }
    errors.push(...lintManifestHeader(parsed, file.path, dir.split("/").at(-1) ?? ""))
    const example = lintDataSchema(lint)
    lintExampleResult(lint)
    if (parsed.kind === "blueprint") lintBlueprint(lint)
    lintRequiredFiles(lint, String(parsed.kind))
    lintManifestRender(lint, parsed, example)
    lintManifestCommands(lint, parsed)
  }
  return errors
}

/** Keyless open-component conformance check: verifies index integrity, semantics, and catalog contracts. */
export async function checkComponents(): Promise<number> {
  const catalog = await generateComponentCatalog("0.0.0-check", COMPONENTS_ROOT)
  const expected = serializeIndex(componentIndex(catalog))
  const committed = await readFile(join(COMPONENTS_ROOT, INDEX_FILE), "utf8").catch(() => "")
  if (committed !== expected) {
    console.error("factory/index.json is stale: run `bun run sync:components`")
    return 1
  }
  const semanticErrors = lintCatalogSemantics(catalog)
  if (semanticErrors.length > 0) {
    for (const line of semanticErrors) console.error(`component semantic error: ${line}`)
    return 1
  }
  for (const file of files) {
    const child = Bun.spawn([process.execPath, "test", "--timeout", "15000", file], {
      cwd: PACKAGE_ROOT,
      stdout: "inherit",
      stderr: "inherit",
      env: { ...process.env, QUALITYLAYER_TEST_BINARY: undefined },
    })
    const code = await child.exited
    if (code !== 0) return code
  }
  return 0
}

if (import.meta.main) {
  checkComponents()
    .then((code) => {
      process.exitCode = code
    })
    .catch((cause: unknown) => {
      console.error(cause instanceof Error ? cause.message : String(cause))
      process.exitCode = 1
    })
}
