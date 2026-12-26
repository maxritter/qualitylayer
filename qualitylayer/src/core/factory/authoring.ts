// Agent-first factory scaffolding; components are scaffolded in component-scaffold.ts and wired into
// a factory in component-wiring.ts.
import { join } from "node:path"
import { parse as parseYaml } from "yaml"
import { catalog } from "#factory-components"
import type { Ctx } from "../../ctx.ts"
import {
  FACTORIES_REPO_DIR,
  type FactoryDraftPayload,
  type FactoryRef,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { ownValue } from "../own-value.ts"
import { type RawTreeFile, readRepoFolder, sha256Text } from "./components/digest.ts"
import { standardFirst } from "./discovery.ts"
import { buildEjectedFactoryFiles } from "./overlay.ts"
import { recordOrEmpty, stringOr } from "./plain-record.ts"
import {
  BUILTIN_BLUEPRINT_NAMES,
  type BuiltinBlueprintName,
  readBuiltinBlueprintFiles,
} from "./standard.ts"
import { titleCase } from "./title-case.ts"

export { scaffoldComponentDraft } from "./component-scaffold.ts"
export { useComponentInFactory } from "./component-wiring.ts"

/** One built-in blueprint of the open gallery (`factory/blueprints/<name>/`). */
export type BlueprintTemplate = {
  name: string
  ref: string
  title: string
  description: string
  icon: string | null
  kind: "task" | "review" | "automation"
  stageCount: number
  /** `blueprint.extends` value a thin overlay uses, or null when only a full copy is possible. */
  extendsRef: string | null
}

/** Built-in blueprints a thin overlay can `extends:` (resolved by `expandFactoryOverlay`). */
const OVERLAY_EXTENDS: Readonly<Record<string, string>> = Object.fromEntries(
  BUILTIN_BLUEPRINT_NAMES.map((name) => [
    name,
    name === "standard" ? STANDARD_FACTORY_ID : `ql/blueprint/${name}`,
  ]),
)

const FACTORY_NAME = /^[a-z][a-z0-9-]{0,62}$/

/** The bare folder name of a new factory: `local/<name>` and `<name>` both mean `<name>`. */
export function normalizeFactoryName(id: string): string {
  const name = id.startsWith("local/") ? id.slice("local/".length) : id
  if (!FACTORY_NAME.test(name)) {
    throw new Error(
      `Invalid factory name "${id}": use a lowercase kebab-case folder name such as "team-delivery".`,
    )
  }
  return name
}

/** Every built-in blueprint in the open gallery, read from the embedded catalog. */
export function listBlueprintTemplates(): BlueprintTemplate[] {
  const textByPath = new Map(catalog.files.map((file) => [file.path, file.text]))
  const readDoc = (path: string) => recordOrEmpty(parseYaml(textByPath.get(path) ?? "") as unknown)
  return catalog.components
    .filter(({ ref }) => ref.startsWith("ql/blueprint/"))
    .map(({ ref, dir }) => {
      const manifest = readDoc(`${dir}/component.yaml`)
      const factory = readDoc(`${dir}/factory.yaml`)
      return blueprintTemplate(ref, manifest, factory)
    })
    .sort((a, b) => standardFirst(a.name, b.name))
}

function blueprintTemplate(
  ref: string,
  manifest: Record<string, unknown>,
  factory: Record<string, unknown>,
): BlueprintTemplate {
  const name = ref.slice("ql/blueprint/".length)
  const { kind } = recordOrEmpty(factory["x-qualitylayer"])
  const { stages } = recordOrEmpty(factory.blueprint)
  return {
    name,
    ref,
    title: stringOr(manifest.title, titleCase(name)),
    description: stringOr(manifest.description, ""),
    icon: stringOr(manifest.icon, null),
    kind: kind === "review" || kind === "automation" ? kind : "task",
    stageCount: Object.keys(recordOrEmpty(stages)).length,
    extendsRef: ownValue(OVERLAY_EXTENDS, name) ?? null,
  }
}

/**
 * A thin overlay: it inherits every stage, prompt, parameter default and review of the blueprint
 * it extends, so starting from it never changes the workflow. Overrides are added below.
 */
function buildThinOverlayYaml(displayName: string, template: BlueprintTemplate): string {
  return [
    `# Extends ${template.title} (${template.extendsRef}) and inherits everything it does.`,
    `# Override a parameter default by redeclaring it under x-qualitylayer.parameters, for example:`,
    `#   securityScans: { type: enum, choices: ["off", auto, always], default: always, scope: task }`,
    `schemaVersion: "0.2.0"`,
    `name: ${displayName}`,
    `description: ${template.title} for this repository, inheriting its stages and defaults.`,
    `repositories: []`,
    `workerDefaults:`,
    `  model: ql/role`,
    ``,
    `x-qualitylayer:`,
    `  profile: 1`,
    `  kind: ${template.kind}`,
    ``,
    `blueprint:`,
    `  extends: ${template.extendsRef}`,
    `  x-qualitylayer:`,
    `    requires: "^1"`,
    ``,
  ].join("\n")
}

/**
 * The files of a new factory, before any write: `overlay` extends the template, `custom` and
 * `eject` copy the whole template. Pure, so the App's starter and the CLI produce the same bytes.
 */
export function buildFactoryStarterFiles(input: {
  name: string
  mode: "overlay" | "custom" | "eject"
  template?: string
}): ReadonlyArray<{ relPath: string; content: string }> {
  const name = normalizeFactoryName(input.name)
  const displayName = titleCase(name)
  const templateName = input.template ?? "standard"
  const template = listBlueprintTemplates().find((entry) => entry.name === templateName)
  if (!template) {
    const known = listBlueprintTemplates()
      .map((entry) => entry.name)
      .join(", ")
    throw new Error(`Unknown blueprint template "${templateName}" (built in: ${known})`)
  }
  if (input.mode === "overlay") {
    if (!template.extendsRef) {
      throw new Error(
        `${template.title} cannot be extended as an overlay yet: start from a full copy (mode "custom") instead.`,
      )
    }
    return [{ relPath: "factory.yaml", content: buildThinOverlayYaml(displayName, template) }]
  }
  const sourceTree = readBuiltinBlueprintFiles(template.name as BuiltinBlueprintName)
  return buildEjectedFactoryFiles({ sourceFiles: sourceTree.files, targetName: name, displayName })
}

/** Scaffolds a new factory (`overlay`, `custom`, or `eject`) as a validated `FactoryDraftPayload`. */
export async function scaffoldFactoryDraft(
  ctx: Ctx,
  checkoutRoot: string,
  input: {
    ref: FactoryRef
    mode: "overlay" | "custom" | "eject"
    template?: BuiltinBlueprintName | (string & {})
  },
): Promise<FactoryDraftPayload> {
  const name = normalizeFactoryName(input.ref.factoryId)
  const relDir = `${FACTORIES_REPO_DIR}/${name}`
  const existingTree: {
    files: Record<string, RawTreeFile>
    treeDigest: string
  } = (await ctx.fs.exists(join(checkoutRoot, relDir)))
    ? await readRepoFolder(ctx, checkoutRoot, relDir)
    : { files: {}, treeDigest: sha256Text("") }

  const files = buildFactoryStarterFiles({
    name,
    mode: input.mode,
    ...(input.template ? { template: input.template } : {}),
  })
  return {
    // Discovery, validation and commit all address a repo factory by its bare folder name.
    ref: { ...input.ref, factoryId: name },
    baseTreeDigest: existingTree.treeDigest,
    files: files.map((file) => ({
      relPath: file.relPath,
      expectedDigest: existingTree.files[file.relPath]?.sha256 ?? null,
      content: file.content,
    })),
  }
}
