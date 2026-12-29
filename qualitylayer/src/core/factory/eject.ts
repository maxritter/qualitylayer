import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  type ComponentRef,
  type FactoryRef,
  type FactorySpec,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { resolveContainedPath } from "../factory-runtime/paths.ts"
import { readRepoFolder, sha256Text } from "./components/digest.ts"
import { resolveComponent } from "./components/resolve.ts"
import { loadFactoryForCheckout } from "./discovery.ts"
import { buildEjectedFactoryFiles } from "./overlay.ts"
import { effectiveStandard } from "./overlay-defaults.ts"
import { componentsFolder, type OwnFolder, personalFolder, repositoryFolder } from "./personal.ts"
import { personalDir } from "./personal-dir.ts"
import { validateFactoryFiles } from "./validator.ts"
import { editYamlPreservingCst } from "./yaml-cst.ts"

type CopiedFile = { relPath: string; rel: string; abs: string; content: string }

/** Standard's copy carries the defaults the person set on it, written into its own parameters. */
function withEffectiveDefaults(content: string, source: FactorySpec, effective: FactorySpec) {
  return editYamlPreservingCst(content, (doc) => {
    for (const [key, def] of Object.entries(effective.parameters)) {
      if (source.parameters[key]?.default !== def.default)
        doc.setIn(["x-qualitylayer", "parameters", key, "default"], def.default)
    }
  })
}

/** Where the copy goes: the repository, or the person's own factories. */
const targetFolder = (ctx: Ctx, { root, target, personal }: FactoryCopyRequest): OwnFolder =>
  personal ? personalFolder(ctx, target) : repositoryFolder(root, target)

const fileIn = (
  { root, dir, relDir }: OwnFolder,
  relPath: string,
  content: string,
): CopiedFile => ({
  relPath,
  rel: `${relDir}/${relPath}`,
  abs: resolveContainedPath(root, `${dir}/${relPath}`, { allowMissingLeaf: true }),
  content,
})

/**
 * The factory's own components, which go along when the copy no longer lies beside them. One that is
 * already there stays; another one of that name stops the copy.
 */
async function copiedComponents(
  ctx: Ctx,
  request: FactoryCopyRequest,
  source: FactorySpec,
): Promise<CopiedFile[]> {
  const { root, ref, personal: toPersonal = false } = request
  const personal = personalDir(source.relDir)
  if (personal === undefined && !toPersonal) return []
  const to = componentsFolder(
    ctx,
    root,
    toPersonal ? personalDir(targetFolder(ctx, request).relDir) : undefined,
  )
  const output: CopiedFile[] = []
  for (const name of Object.keys(source.components)) {
    if (!name.startsWith("local/")) continue
    const component = await resolveComponent(
      ctx,
      root,
      { ...ref, ...(personal === undefined ? {} : { personal }) },
      name as ComponentRef,
    )
    const folder = name.slice("local/".length)
    const there = await readRepoFolder(ctx, to.root, `${to.dir}/${folder}`)
    if (there.treeDigest === component?.descriptor.digest) continue
    const replaces = toPersonal && request.overwrite
    if (!replaces && (there.symlinks.length > 0 || Object.keys(there.files).length > 0))
      throw new Error(
        `Another component already lies at ${to.relDir}/${folder}. Rename one of the two, then copy again.`,
      )
    for (const [relPath, { content }] of Object.entries(component?.rawFiles ?? {}))
      output.push(fileIn(to, `${folder}/${relPath}`, content))
  }
  return output
}

async function buildCopy(
  ctx: Ctx,
  request: FactoryCopyRequest,
): Promise<{ files: CopiedFile[]; components: CopiedFile[] }> {
  const { root, ref, target } = request
  const source = await loadFactoryForCheckout(ctx, root, ref)
  if (!source.spec.valid) throw new Error("Repair the source factory before copying it.")
  const standard =
    source.spec.id === STANDARD_FACTORY_ID
      ? await effectiveStandard(ctx, source.spec, ref.projectId, root)
      : null
  const personal = personalDir(source.spec.relDir) !== undefined
  const files = buildEjectedFactoryFiles({
    sourceFiles: source.rawFiles,
    targetName: target,
    displayName: target,
  })
    .filter(({ relPath }) => !personal || !relPath.startsWith("components/"))
    .map(({ relPath, content }) =>
      fileIn(
        targetFolder(ctx, request),
        relPath,
        standard && relPath === "factory.yaml"
          ? withEffectiveDefaults(content, source.spec, standard.spec)
          : content,
      ),
    )
  return { files, components: await copiedComponents(ctx, request, source.spec) }
}

/** The copy as it will be read there; its components were read with the source. */
async function assertValidCopy(
  target: { id: string; relDir: string },
  output: readonly CopiedFile[],
): Promise<void> {
  const rawFiles = Object.fromEntries(
    output.map(({ relPath, content }) => [relPath, { content, sha256: sha256Text(content) }]),
  )
  const checked = await validateFactoryFiles({ ...target, builtIn: false, rawFiles })
  if (!checked.valid)
    throw new Error(
      checked.diagnostics.find((d) => d.severity === "error")?.message ?? "Invalid factory copy.",
    )
}

export type FactoryCopyRequest = {
  /** The checkout the source is read from, and the copy written to. */
  root: string
  ref: FactoryRef
  /** The copy's own factory id, and the name the App shows. */
  target: string
  overwrite: boolean
  /** To the person's own factories instead of the repository. */
  personal?: boolean
}

export async function copyFactory(ctx: Ctx, request: FactoryCopyRequest) {
  const { target, overwrite } = request
  const { root, dir, relDir } = targetFolder(ctx, request)
  const path = resolveContainedPath(root, dir, { allowMissingLeaf: true })
  const collision = { collision: true as const, target: relDir, factoryId: target }
  if (!overwrite && (await ctx.fs.exists(path))) return collision
  const { files, components } = await buildCopy(ctx, request)
  await assertValidCopy({ id: target, relDir }, files)
  return ctx.fs.withLock(join(ctx.home, "factory-copy.lock"), async () => {
    if (!overwrite && (await ctx.fs.exists(path))) return collision
    const output = [...components, ...files]
    for (const file of output) {
      await ctx.fs.mkdir(dirname(file.abs))
      if (overwrite) await ctx.fs.atomicWrite(file.abs, file.content)
      else await ctx.fs.writeFile(file.abs, file.content, { exclusive: true })
    }
    return { collision: false as const, files: output.map((f) => f.rel) }
  })
}
