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

function lintRenderTree(
  tree: unknown,
  where: string,
  example: unknown,
  hasExample: boolean,
  errors: string[],
): void {
  if (!Array.isArray(tree) || tree.length === 0) {
    errors.push(`${where}: render tree must be a non-empty array`)
    return
  }
  for (const [idx, node] of tree.entries()) {
    const loc = `${where}[${idx}]`
    if (!isRecord(node) || typeof node.as !== "string" || !TIER1_PRIMITIVES.has(node.as)) {
      errors.push(`${loc}: invalid Tier 1 primitive`)
      continue
    }
    if (typeof node.from === "string") {
      if (!POINTER.test(node.from)) errors.push(`${loc}: invalid JSON pointer ${node.from}`)
      else if (hasExample && !pointerValue(example, node.from).found)
        errors.push(`${loc}: pointer ${node.from} not found in example.json`)
    }
    if (typeof node.when === "string" && !POINTER.test(node.when)) {
      errors.push(`${loc}: invalid when JSON pointer ${node.when}`)
    }
    if (node.as === "fold") {
      lintRenderTree(node.children, `${loc}.children`, example, hasExample, errors)
    } else if (node.as === "tabs" && Array.isArray(node.tabs)) {
      for (const [tIdx, tab] of node.tabs.entries()) {
        if (isRecord(tab))
          lintRenderTree(tab.children, `${loc}.tabs[${tIdx}].children`, example, hasExample, errors)
      }
    }
  }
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

function lintBlueprint(dir: string, byPath: Map<string, string>, errors: string[]): void {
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
  const xql = isRecord(parsed["x-qualitylayer"]) ? parsed["x-qualitylayer"] : null
  if (!xql || xql.profile !== QL_FACTORY_PROFILE) {
    errors.push(`${dir}/factory.yaml: x-qualitylayer.profile must be ${QL_FACTORY_PROFILE}`)
  }
  const bp = isRecord(parsed.blueprint) ? parsed.blueprint : null
  const stages = bp && isRecord(bp.stages) ? bp.stages : {}
  for (const [key, stage] of Object.entries(stages)) {
    if (!isRecord(stage)) continue
    const prompt = isRecord(stage.prompt) ? stage.prompt : null
    if (prompt && typeof prompt.file === "string" && !byPath.has(`${dir}/${prompt.file}`)) {
      errors.push(`${dir}/factory.yaml: stage ${key} prompt file missing (${prompt.file})`)
    }
    if (
      typeof stage.worker === "string" &&
      !byPath.has(`${dir}/workers/${stage.worker}/worker.md`)
    ) {
      errors.push(`${dir}/factory.yaml: stage ${key} worker missing (${stage.worker})`)
    }
  }
  const reviews = xql && isRecord(xql.reviews) ? xql.reviews : {}
  for (const [id, review] of Object.entries(reviews)) {
    if (!isRecord(review)) continue
    const brief = isRecord(review.brief) ? review.brief : null
    if (brief && typeof brief.file === "string" && !byPath.has(`${dir}/${brief.file}`)) {
      errors.push(`${dir}/factory.yaml: review ${id} brief missing (${brief.file})`)
    }
  }
}

function lintManifestRender(
  dir: string,
  parsed: Record<string, unknown>,
  byPath: Map<string, string>,
  example: unknown,
  hasExample: boolean,
  errors: string[],
): void {
  const render = isRecord(parsed.render) ? parsed.render : null
  if (!render) return
  if (!isRecord(parsed.data) || typeof parsed.data.source !== "string") {
    errors.push(`${dir}/component.yaml: render requires data.source`)
  }
  if (render.tier === 1) {
    lintRenderTree(render.tree, `${dir}/component.yaml#render.tree`, example, hasExample, errors)
  } else if (render.tier === 2) {
    lintRenderTree(
      render.fallback,
      `${dir}/component.yaml#render.fallback`,
      example,
      hasExample,
      errors,
    )
    const view = byPath.get(`${dir}/view.html`)
    if (view === undefined) {
      errors.push(`${dir}: Tier 2 component missing view.html`)
    } else {
      if (Buffer.byteLength(view) > MAX_VIEW_BYTES)
        errors.push(`${dir}/view.html: exceeds ${MAX_VIEW_BYTES} byte limit`)
      if (EXTERNAL_VIEW_URL.test(view))
        errors.push(`${dir}/view.html: external http/https resource references are forbidden`)
    }
  } else {
    errors.push(`${dir}/component.yaml: render.tier must be 1 or 2`)
  }
}

function lintManifestCommands(
  dir: string,
  parsed: Record<string, unknown>,
  errors: string[],
): void {
  const check = isRecord(parsed.check) ? parsed.check : null
  if (check && typeof check.run === "string" && FORBIDDEN_CMD.test(check.run)) {
    errors.push(`${dir}/component.yaml: check.run contains forbidden bypass or git write command`)
  }
  const review = isRecord(parsed.review) ? parsed.review : null
  const revCmd = review && isRecord(review.command) ? review.command : null
  if (revCmd && typeof revCmd.run === "string" && FORBIDDEN_CMD.test(revCmd.run)) {
    errors.push(
      `${dir}/component.yaml: review.command.run contains forbidden bypass or git write command`,
    )
  }
}

function lintComponentSidecars(
  dir: string,
  parsed: Record<string, unknown>,
  byPath: Map<string, string>,
  errors: string[],
): { example: unknown; hasExample: boolean } {
  const schemaText = byPath.get(`${dir}/data.schema.json`)
  let example: unknown = null
  let hasExample = false
  if (schemaText !== undefined) {
    if (Buffer.byteLength(schemaText) > MAX_SCHEMA_BYTES)
      errors.push(`${dir}/data.schema.json: exceeds ${MAX_SCHEMA_BYTES} byte limit`)
    try {
      const schemaObj: unknown = JSON.parse(schemaText)
      if (hasRemoteRef(schemaObj)) errors.push(`${dir}/data.schema.json: remote $ref is forbidden`)
    } catch {
      errors.push(`${dir}/data.schema.json: invalid JSON`)
    }
    const exampleText = byPath.get(`${dir}/example.json`)
    if (exampleText === undefined) {
      errors.push(`${dir}: data.schema.json requires example.json`)
    } else {
      try {
        example = JSON.parse(exampleText)
        hasExample = true
      } catch {
        errors.push(`${dir}/example.json: invalid JSON`)
      }
    }
  }
  const exampleResultText = byPath.get(`${dir}/example-result.json`)
  if (exampleResultText !== undefined) {
    try {
      const res = JSON.parse(exampleResultText)
      if (!isRecord(res) || res.format !== QL_CHECK_RESULT_FORMAT || !Array.isArray(res.findings))
        errors.push(`${dir}/example-result.json: invalid ${QL_CHECK_RESULT_FORMAT} fixture`)
    } catch {
      errors.push(`${dir}/example-result.json: invalid JSON`)
    }
  }
  if (parsed.kind === "blueprint") lintBlueprint(dir, byPath, errors)
  if (parsed.kind === "stage") {
    if (!byPath.has(`${dir}/stage.yaml`)) errors.push(`${dir}: stage component missing stage.yaml`)
    if (!byPath.has(`${dir}/prompt.md`)) errors.push(`${dir}: stage component missing prompt.md`)
  }
  if (parsed.kind === "skill" && !byPath.has(`${dir}/SKILL.md`)) {
    errors.push(`${dir}: skill component missing SKILL.md`)
  }
  return { example, hasExample }
}

/** Keyless semantic lint across all manifests, schemas, examples, and blueprints in the catalog. */
export function lintCatalogSemantics(catalog: ComponentCatalog): string[] {
  const errors: string[] = []
  const byPath = new Map(catalog.files.map((file) => [file.path, file.text]))
  for (const file of catalog.files) {
    if (!file.path.endsWith("/component.yaml")) continue
    const dir = file.path.slice(0, -"/component.yaml".length)
    const folder = dir.split("/").at(-1) ?? ""
    const parsed = parseYamlSafe(file.text, file.path, errors)
    if (!isRecord(parsed)) {
      errors.push(`${file.path}: must parse as a YAML mapping`)
      continue
    }
    if (parsed.protocol !== QL_COMPONENT_PROTOCOL)
      errors.push(`${file.path}: protocol must be ${QL_COMPONENT_PROTOCOL}`)
    if (typeof parsed.kind !== "string" || !ALLOWED_KINDS.has(parsed.kind))
      errors.push(`${file.path}: invalid kind ${String(parsed.kind)}`)
    if (parsed.name !== folder)
      errors.push(`${file.path}: name (${String(parsed.name)}) must match folder (${folder})`)
    if (typeof parsed.version !== "string" || !SEMVER.test(parsed.version))
      errors.push(`${file.path}: invalid semver version`)
    if (parsed.license !== "Apache-2.0") errors.push(`${file.path}: license must be Apache-2.0`)
    const compat = isRecord(parsed.compat) ? parsed.compat : null
    if (compat?.ofs !== "0.2.0" || compat.qlProfile !== QL_FACTORY_PROFILE)
      errors.push(`${file.path}: compat must declare ofs "0.2.0" and qlProfile 1`)
    const { example, hasExample } = lintComponentSidecars(dir, parsed, byPath, errors)
    lintManifestRender(dir, parsed, byPath, example, hasExample, errors)
    lintManifestCommands(dir, parsed, errors)
  }
  return errors
}

/** Keyless open-component conformance check: verifies index integrity, semantics, and catalog contracts. */
export async function checkComponents(): Promise<number> {
  const catalog = await generateComponentCatalog("0.0.0-check", COMPONENTS_ROOT)
  const expected = serializeIndex(componentIndex(catalog))
  const committed = await readFile(join(COMPONENTS_ROOT, INDEX_FILE), "utf8").catch(() => "")
  if (committed !== expected) {
    console.error("qualitylayer/factory/index.json is stale: run `bun run sync:components`")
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
