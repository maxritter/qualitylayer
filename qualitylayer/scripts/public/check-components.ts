import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { QL_COMPONENT_PROTOCOL, QL_FACTORY_PROFILE } from "../../src/factory-contracts.ts"
import { isRecord, type Lint, parseYamlSafe, recordOf } from "./component-lint.ts"
import { lintBlueprint } from "./component-lint-blueprint.ts"
import { lintDataSchema, lintExampleResult } from "./component-lint-data.ts"
import { lintManifestRender } from "./component-lint-render.ts"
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
const FORBIDDEN_CMD =
  /--dangerously-skip-permissions|--dangerously-bypass-approvals-and-sandbox|danger-full-access|bypassPermissions|--yolo\b|--always-approve|--allow-all\b|--auto-approve|--approval-mode[= ]yolo|git\s+push|git\s+commit|git\s+merge/
const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$/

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
