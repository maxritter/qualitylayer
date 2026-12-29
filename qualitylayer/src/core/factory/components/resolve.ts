// Resolves built-in `ql/*` and repo-local `local/*` components and validates component drafts.

import { join } from "node:path"
import { catalog } from "#factory-components"
import type { Ctx } from "../../../ctx.ts"
import {
  COMPONENTS_REPO_DIR,
  type ComponentDescriptor,
  type ComponentDraftPayload,
  type ComponentRef,
  type ComponentScope,
  type FactoryDiagnostic,
  type FactoryGitVisibility,
} from "../../../factory-contracts.ts"
import { byCode } from "../../code-order.ts"
import { linkInside } from "../../factory-runtime/paths.ts"
import { componentsFolder } from "../personal.ts"
import {
  isSafeRelPath,
  linkProblem,
  type RawTreeFile,
  readRepoFolder,
  sha256Text,
} from "./digest.ts"
import { type ParsedComponent, validateComponentTree } from "./manifest.ts"

/** The folder name of a repo-local component. */
const COMPONENT_NAME = /^[a-z][a-z0-9-]{0,31}$/

/** Loads all built-in `ql/*` components from the open `#factory-components` catalog. */
export function loadBuiltinComponents(): ParsedComponent[] {
  const results: ParsedComponent[] = []
  for (const entry of catalog.components) {
    const prefix = `${entry.dir}/`
    const rawFiles: Record<string, RawTreeFile> = {}
    for (const file of catalog.files) {
      if (file.path.startsWith(prefix)) {
        rawFiles[file.path.slice(prefix.length)] = {
          content: file.text,
          sha256: file.sha256,
        }
      }
    }
    const folderName = entry.dir.split("/").at(-1) ?? entry.dir
    results.push(
      validateComponentTree({
        ref: entry.ref as ComponentRef,
        origin: "builtin",
        folderName,
        relDir: null,
        rawFiles,
        gitShareState: "committed",
      }),
    )
  }
  return results.sort((a, b) => byCode(a.descriptor.ref, b.descriptor.ref))
}

let cachedBuiltins: Map<string, ParsedComponent> | null = null

export function builtinComponentMap(): ReadonlyMap<string, ParsedComponent> {
  if (cachedBuiltins === null) {
    cachedBuiltins = new Map(loadBuiltinComponents().map((c) => [c.descriptor.ref, c]))
  }
  return cachedBuiltins
}

type ResolveComponentOptions = {
  gitShareState?: FactoryGitVisibility["overall"]
  usedBy?: readonly string[]
}

function resolveBuiltinComponent(
  ref: ComponentRef,
  usedBy: readonly string[] | undefined,
): ParsedComponent | null {
  const found = builtinComponentMap().get(ref)
  if (!found) return null
  return usedBy ? { ...found, descriptor: { ...found.descriptor, usedBy } } : found
}

async function resolveLocalComponent(
  ctx: Ctx,
  checkoutRoot: string,
  { personal }: ComponentScope,
  ref: ComponentRef,
  options: ResolveComponentOptions,
): Promise<ParsedComponent | null> {
  const name = ref.slice("local/".length)
  if (!COMPONENT_NAME.test(name)) return null
  const place = componentsFolder(ctx, checkoutRoot, personal)
  const relDir = `${place.relDir}/${name}`
  const tree = await readRepoFolder(ctx, place.root, `${place.dir}/${name}`)
  const empty = Object.keys(tree.files).length === 0
  if (empty && tree.symlinks.length === 0) return null
  const found = validateComponentTree({
    ref,
    origin: "local",
    folderName: name,
    relDir,
    rawFiles: tree.files,
    gitShareState: options.gitShareState ?? "unknown",
    usedBy: options.usedBy ?? [],
  })
  // A folder that is a link has nothing else to say: none of its files were read.
  const diagnostics = [
    ...tree.symlinks.map(linkProblem),
    ...(empty ? [] : found.descriptor.diagnostics),
  ]
  return {
    ...found,
    descriptor: {
      ...found.descriptor,
      valid: !diagnostics.some((d) => d.severity === "error"),
      diagnostics,
    },
  }
}

/** Resolves a built-in (`ql/*`) component, or a `local/*` one of the repository or, with `scope.personal`, of that factory. */
export async function resolveComponent(
  ctx: Ctx,
  checkoutRoot: string,
  scope: ComponentScope,
  ref: ComponentRef,
  options?: ResolveComponentOptions | null,
): Promise<ParsedComponent | null> {
  if (ref.startsWith("ql/")) return resolveBuiltinComponent(ref, options?.usedBy)
  if (ref.startsWith("local/")) {
    return resolveLocalComponent(ctx, checkoutRoot, scope, ref, options ?? {})
  }
  return null
}

/**
 * The folders a repository keeps under `relDir`, with those that are links, so that each is named
 * and refused. When `relDir` is itself behind a link nothing in it is looked at: its own name stands
 * for all of it.
 */
export async function repoFolderNames(
  ctx: Ctx,
  checkoutRoot: string,
  relDir: string,
): Promise<string[]> {
  if (linkInside(checkoutRoot, relDir) !== null) return [relDir.split("/").at(-1) ?? relDir]
  const root = join(checkoutRoot, relDir)
  if (!(await ctx.fs.exists(root))) return []
  return (await ctx.fs.entries(root))
    .filter(
      ({ name, kind }) =>
        kind === "directory" ||
        (kind === "other" && linkInside(checkoutRoot, `${relDir}/${name}`) !== null),
    )
    .map(({ name }) => name)
    .sort(byCode)
}

/** Lists all built-in `ql/*` + repo-local `.qualitylayer/components/*` components. */
export async function listComponentsForCheckout(
  ctx: Ctx,
  checkoutRoot: string,
  scope: ComponentScope,
  gitShareByDir?: ReadonlyMap<string, FactoryGitVisibility["overall"]>,
): Promise<ComponentDescriptor[]> {
  const descriptors: ComponentDescriptor[] = [...builtinComponentMap().values()].map(
    (entry) => entry.descriptor,
  )

  const place = componentsFolder(ctx, checkoutRoot, scope.personal)
  for (const name of await repoFolderNames(ctx, place.root, place.dir)) {
    if (COMPONENT_NAME.test(name)) {
      const ref: ComponentRef = `local/${name}`
      const relDir = `${place.relDir}/${name}`
      const parsed = await resolveComponent(ctx, checkoutRoot, scope, ref, {
        gitShareState: gitShareByDir?.get(relDir) ?? "unknown",
      })
      if (parsed) descriptors.push(parsed.descriptor)
    }
  }

  return descriptors.sort((a, b) => byCode(a.ref, b.ref))
}

/** Validates an in-memory `ComponentDraftPayload` without touching disk. */
export async function validateComponentDraftFiles(
  draft: ComponentDraftPayload,
): Promise<{ valid: boolean; diagnostics: FactoryDiagnostic[]; descriptor?: ComponentDescriptor }> {
  const diagnostics: FactoryDiagnostic[] = []
  if (!COMPONENT_NAME.test(draft.name)) {
    diagnostics.push({
      severity: "error",
      code: "ql.component.name",
      message: `Invalid component name "${draft.name}": use lowercase kebab-case (1-32 chars)`,
      file: "component.yaml",
    })
  }
  const rawFiles: Record<string, RawTreeFile> = {}
  for (const file of draft.files) {
    if (!isSafeRelPath(file.relPath)) {
      diagnostics.push({
        severity: "error",
        code: "ql.component.path",
        message: `Unsafe component file path: ${file.relPath}`,
        file: file.relPath,
      })
      continue
    }
    rawFiles[file.relPath] = { content: file.content, sha256: sha256Text(file.content) }
  }
  const parsed = validateComponentTree({
    ref: `local/${draft.name}`,
    origin: "local",
    folderName: draft.name,
    relDir: `${COMPONENTS_REPO_DIR}/${draft.name}`,
    rawFiles,
  })
  const allDiagnostics = [...diagnostics, ...parsed.descriptor.diagnostics]
  const valid = !allDiagnostics.some((d) => d.severity === "error")
  return {
    valid,
    diagnostics: allDiagnostics,
    descriptor: { ...parsed.descriptor, valid, diagnostics: allDiagnostics },
  }
}
