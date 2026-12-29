import { createHash } from "node:crypto"
import { lstat, readFile, realpath, writeFile } from "node:fs/promises"
import { relative, resolve } from "node:path"
import {
  assetHash,
  composeAsset,
  createAssetBundle,
  serializeAssetBundle,
} from "../../src/workflow/asset-bundle.ts"
import type {
  AssetDefinition,
  AssetId,
  AssetSource,
  WorkflowBundle,
} from "../../src/workflow/asset-contract.ts"

export const PACKAGE_ROOT = resolve(import.meta.dir, "../..")

const PHASES = [
  "task",
  "another-review",
  "artifact-authoring",
  "artifact-check",
  "cross-review",
  "cross-review-round",
  "judge",
  "line-question",
  "quality-security",
  "review",
  "review-triage",
  "ship",
  "show-me",
  "stage-review",
]

const SKILLS = {
  main: "workflow",
  artifact: "artifact",
  manage: "manage",
  quality: "quality",
  chat: "chat",
}
const MOD_FILES = [
  ".claude-plugin/plugin.json",
  "hooks/atoms.ts",
  "hooks/band-layout.ts",
  "hooks/band-line.ts",
  "hooks/band-model.ts",
  "hooks/band.tsx",
  "hooks/board-model.ts",
  "hooks/board.tsx",
  "hooks/hooks.json",
  "hooks/palette.tsx",
  "hooks/pane-sections.tsx",
  "hooks/pane.tsx",
  "hooks/register.tsx",
  "hooks/register.test.tsx",
  "hooks/session-use.ts",
  "hooks/status.ts",
  "types/index.d.ts",
]

export const ASSET_DEFINITIONS: readonly AssetDefinition[] = [
  ...PHASES.map(
    (name): AssetDefinition => ({
      id: `phase:${name}`,
      transform: "join",
      sources: [`src/workflow/phases/${name}.md`],
    }),
  ),
  ...["artifact", "page", "wireframe"].map(
    (name): AssetDefinition => ({
      id: `template:${name}`,
      transform: "verbatim",
      sources: [`src/workflow/artifacts/${name}.html.tmpl`],
    }),
  ),
  ...Object.entries(SKILLS).map(
    ([name, folder]): AssetDefinition => ({
      id: `skill:${name}`,
      transform: "verbatim",
      sources: [`src/skills/ql-${folder}/SKILL.md`],
    }),
  ),
  ...["pi.ts.tmpl", "opencode.ts.tmpl"].map(
    (name): AssetDefinition => ({
      id: `native:${name}`,
      transform: "verbatim",
      sources: [`src/workflow/native/${name}`],
    }),
  ),
  ...MOD_FILES.map(
    (name): AssetDefinition => ({
      id: `bootstrap:mod/${name}`,
      transform: "verbatim",
      sources: [`src/workflow/mod/qualitylayer/${name}`],
    }),
  ),
]

// Conservative provenance: bind all application runtime files, including text/data/static inputs.
// Hashing unrelated public UI files costs metadata but avoids a silently incomplete producer list.
// This is not a publication allowlist. Retired application paths leave with their implementation.
const RUNTIME_INPUTS = "src/**/*"
const NONPUBLIC_OR_GENERATED = [
  // Encrypted in this repository: a copy without the key makes the same bundle.
  "src/core/licence/",
  "src/core/engine/",
  "src/server/ui/",
  "src/memory-engine/payloads/",
  "src/memory-embed/assets/",
] as const

async function sourceFile(root: string, path: string): Promise<string> {
  const target = resolve(root, path)
  const actual = await realpath(target)
  const inside = relative(await realpath(root), actual)
  if (inside.startsWith("../") || inside === ".." || inside.startsWith("/"))
    throw new Error(`Asset source escapes package: ${path}`)
  if (!(await lstat(target)).isFile())
    throw new Error(`Asset source is not a regular file: ${path}`)
  return target
}

export async function generateWorkflowBundle(
  version: string,
  root = PACKAGE_ROOT,
): Promise<WorkflowBundle> {
  const files = new Map<string, Buffer>()
  const bytes = async (path: string) => {
    let source = files.get(path)
    if (source === undefined) {
      source = await readFile(await sourceFile(root, path))
      files.set(path, source)
    }
    return source
  }
  const read = async (path: string) => (await bytes(path)).toString("utf8")
  const assets = []
  for (const definition of ASSET_DEFINITIONS) {
    const inputs = await Promise.all(definition.sources.map(read))
    const text = composeAsset(definition.transform, inputs)
    assets.push({
      ...definition,
      sources: definition.sources.map((path, index) => ({
        path,
        sha256: assetHash(inputs[index] as string),
      })),
      text,
      sha256: assetHash(text),
    })
  }
  const contextualFiles = new Set(["scripts/public/workflow-assets.ts"])
  for await (const path of new Bun.Glob(RUNTIME_INPUTS).scan({
    cwd: root,
    onlyFiles: true,
    dot: true,
  }))
    if (
      !path.endsWith("/.DS_Store") &&
      !NONPUBLIC_OR_GENERATED.some((prefix) => path.startsWith(prefix))
    )
      contextualFiles.add(path)
  const composition: AssetSource[] = []
  for (const path of [...contextualFiles].sort())
    composition.push({
      path,
      sha256: createHash("sha256")
        .update(await bytes(path))
        .digest("hex"),
    })
  return createAssetBundle(version, assets, composition)
}

export function assetTexts(bundle: WorkflowBundle): Record<AssetId, string> {
  return Object.fromEntries(bundle.assets.map((asset) => [asset.id, asset.text]))
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.length !== 4 || args[0] !== "--version" || args[2] !== "--out")
    throw new Error(
      "Usage: bun scripts/public/workflow-assets.ts --version <exact-version> --out <file>",
    )
  const bundle = await generateWorkflowBundle(args[1] as string)
  await writeFile(args[3] as string, serializeAssetBundle(bundle))
  console.log(`${bundle.digest}  ${args[3]}`)
}
