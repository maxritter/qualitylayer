// Which factories use a component.
import type { Ctx } from "../../ctx.ts"
import { FACTORIES_REPO_DIR, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { type RawTreeFile, readRepoFolder } from "./components/digest.ts"
import { repoFolderNames } from "./components/resolve.ts"
import { parsePageOutline } from "./page-outline.ts"
import { isRecord } from "./plain-record.ts"
import { readBuiltinBlueprintFiles } from "./standard.ts"
import { parseYamlCst, splitFrontmatterCst } from "./yaml-cst.ts"

const REF_LISTS = ["onSlice", "onTurnEnd", "blocks"]

const isComponentRef = (value: unknown): value is string =>
  typeof value === "string" && /^(?:ql|local)\//.test(value)

function collectRefsInValue(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectRefsInValue(item, out)
    return
  }
  if (!isRecord(value)) return
  const named = [
    value.component,
    value.extends,
    ...REF_LISTS.flatMap((key) => {
      const list = value[key]
      return Array.isArray(list) ? list : []
    }),
  ]
  for (const ref of named) if (isComponentRef(ref)) out.add(ref)
  for (const inner of Object.values(value)) collectRefsInValue(inner, out)
}

function collectRefsFromFactoryFiles(rawFiles: Record<string, RawTreeFile>): Set<string> {
  const refs = new Set<string>()
  const factoryFile = rawFiles["factory.yaml"]
  if (factoryFile) {
    const parsed = parseYamlCst(factoryFile.content, "factory.yaml", [])
    collectRefsInValue(parsed.value, refs)
  }
  for (const [relPath, file] of Object.entries(rawFiles)) {
    if (/^stages\/[^/]+\.md$/.test(relPath)) {
      const split = splitFrontmatterCst(file.content, relPath, [], false)
      if (split.frontmatter) collectRefsInValue(split.frontmatter, refs)
    }
    if (/^pages\/[^/]+\.md$/.test(relPath))
      for (const { block } of parsePageOutline(file.content, "plan").sections)
        if (block !== null) refs.add(block)
  }
  return refs
}

/**
 * Scans built-in `ql/standard` and all repo-local `.qualitylayer/factories/*` factories (including
 * thin overlays and partially-invalid drafts) to map each component ref to the sorted list of
 * factory IDs that reference it.
 */
export async function collectComponentUsageMap(
  ctx: Ctx,
  checkoutRoot: string,
): Promise<Map<string, string[]>> {
  const usage = new Map<string, Set<string>>()
  const record = (factoryId: string, refs: Set<string>) => {
    for (const ref of refs) {
      let set = usage.get(ref)
      if (!set) {
        set = new Set<string>()
        usage.set(ref, set)
      }
      set.add(factoryId)
    }
  }

  const standardTree = readBuiltinBlueprintFiles("standard")
  record(STANDARD_FACTORY_ID, collectRefsFromFactoryFiles(standardTree.files))

  for (const name of await repoFolderNames(ctx, checkoutRoot, FACTORIES_REPO_DIR)) {
    const { files } = await readRepoFolder(ctx, checkoutRoot, `${FACTORIES_REPO_DIR}/${name}`)
    if (files["factory.yaml"]) record(name, collectRefsFromFactoryFiles(files))
  }

  const out = new Map<string, string[]>()
  for (const [ref, set] of usage.entries()) {
    out.set(ref, [...set].sort(byCode))
  }
  return out
}
