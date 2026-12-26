import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  FACTORIES_REPO_DIR,
  type FactoryRef,
  type FactorySpec,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { resolveContainedPath } from "../factory-runtime/paths.ts"
import { sha256Text } from "./components/digest.ts"
import { loadFactoryForCheckout } from "./discovery.ts"
import { buildEjectedFactoryFiles } from "./overlay.ts"
import { effectiveStandard } from "./overlay-defaults.ts"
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

async function buildCopy(
  ctx: Ctx,
  root: string,
  ref: FactoryRef,
  dir: string,
  naming: { targetName: string; suffix: string },
): Promise<CopiedFile[]> {
  const source = await loadFactoryForCheckout(ctx, root, ref)
  if (!source.spec.valid) throw new Error("Repair the source factory before copying it.")
  const standard =
    source.spec.id === STANDARD_FACTORY_ID
      ? await effectiveStandard(ctx, source.spec, ref.projectId, root)
      : null
  const files = buildEjectedFactoryFiles({
    sourceFiles: source.rawFiles,
    targetName: naming.targetName,
    displayName: source.spec.name + naming.suffix,
  })
  return files.map(({ relPath, content }) => {
    const rel = `${dir}/${relPath}`
    return {
      relPath,
      rel,
      abs: resolveContainedPath(root, rel, { allowMissingLeaf: true }),
      content:
        standard && relPath === "factory.yaml"
          ? withEffectiveDefaults(content, source.spec, standard.spec)
          : content,
    }
  })
}

async function assertValidCopy(
  ctx: Ctx,
  root: string,
  ref: FactoryRef,
  target: { id: string; relDir: string },
  output: readonly CopiedFile[],
): Promise<void> {
  const rawFiles = Object.fromEntries(
    output.map(({ relPath, content }) => [relPath, { content, sha256: sha256Text(content) }]),
  )
  const checked = await validateFactoryFiles({
    ctx,
    checkoutRoot: root,
    ...target,
    builtIn: false,
    rawFiles,
    scope: ref,
  })
  if (!checked.valid)
    throw new Error(
      checked.diagnostics.find((d) => d.severity === "error")?.message ?? "Invalid factory copy.",
    )
}

export type FactoryCopyRequest = {
  /** The checkout the copy is written to. */
  root: string
  ref: FactoryRef
  /** The copy's own factory id. */
  target: string
  mode: "copy" | "eject"
  overwrite: boolean
}

export async function copyFactory(ctx: Ctx, request: FactoryCopyRequest) {
  const { root, ref, target, mode, overwrite } = request
  const dir = `${FACTORIES_REPO_DIR}/${target}`
  const path = resolveContainedPath(root, dir, { allowMissingLeaf: true })
  const collision = { collision: true as const, target: dir, factoryId: target }
  if (!overwrite && (await ctx.fs.exists(path))) return collision
  const output = await buildCopy(ctx, root, ref, dir, {
    targetName: target,
    suffix: mode === "copy" ? " (Copy)" : " (Ejected)",
  })
  await assertValidCopy(ctx, root, ref, { id: target, relDir: dir }, output)
  return ctx.fs.withLock(join(ctx.home, "factory-copy.lock"), async () => {
    if (!overwrite && (await ctx.fs.exists(path))) return collision
    for (const file of output) {
      await ctx.fs.mkdir(dirname(file.abs))
      if (overwrite) await ctx.fs.atomicWrite(file.abs, file.content)
      else await ctx.fs.writeFile(file.abs, file.content, { exclusive: true })
    }
    return { collision: false as const, files: output.map((f) => f.rel) }
  })
}
