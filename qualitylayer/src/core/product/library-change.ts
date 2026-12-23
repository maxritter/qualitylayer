import { randomUUID } from "node:crypto"
import { realpath } from "node:fs/promises"
import { join, relative, resolve, sep } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { buildAgentDocs } from "./dual-doc.ts"
import { planFreshMakekit } from "./import-makekit.ts"
import { writeImportTransaction } from "./import-transaction.ts"
import { checkpoint, copyFiles } from "./library-copies.ts"
import {
  CONTEXT_PATH,
  fingerprint,
  managedDesign,
  PRODUCT_FILE,
  PRODUCT_PATH,
  readDesignFiles,
  readProductFiles,
  type WorkspaceFiles,
} from "./library-files.ts"
import {
  directoryIdentity,
  encode,
  isWithin,
  libraryDir,
  writeSourcePath,
} from "./library-source.ts"
import { status } from "./library-status.ts"
import type { ProductChange, ProductLibraryStatus } from "./library-types.ts"
import { withProductLock } from "./lock.ts"
import { isMakekitInstalled } from "./makekit-availability.ts"
import { previewMakekit, readMakekitProduct } from "./makekit-source.ts"
import { formatPrinciplesMarkdown, parseProductJson } from "./schema.ts"
import { initialProduct, readProductWorkspace } from "./store.ts"

const held = (message: string) => err({ code: "held", message })

export async function assertFreeDesign(
  root: string,
  artifact: string | undefined,
  previous: WorkspaceFiles,
) {
  if (!artifact || artifact === managedDesign(previous)) return
  if ((await readDesignFiles(root, artifact)).size > 0)
    throw new Error(`The Design artifact "${artifact}" already exists in this checkout.`)
}

function localProduct(options: { name: string; brief?: string; defaultDesignArtifact?: string }) {
  const product = initialProduct(options)
  const parsed = parseProductJson(product)
  if (!parsed.ok) throw new Error(parsed.message)
  const principlesMd = formatPrinciplesMarkdown([])
  const docs = buildAgentDocs(product, [], principlesMd)
  return new Map<string, string>([
    [PRODUCT_FILE, encode(product)],
    [CONTEXT_PATH, encode({ id: randomUUID(), origin: "local" })],
    [`${PRODUCT_PATH}/principles.md`, principlesMd],
    [`${PRODUCT_PATH}/prd.json`, encode({ v: 1, fingerprint: "", epics: [], stories: [] })],
    [`${PRODUCT_PATH}/agent/manifest.json`, encode(docs.manifest)],
    [`${PRODUCT_PATH}/agent/brief.md`, docs.brief],
    [`${PRODUCT_PATH}/agent/principles.md`, docs.principles],
    [`${PRODUCT_PATH}/agent/design-rules.md`, docs.designRules],
    [`${PRODUCT_PATH}/agent/personas.md`, docs.personas],
  ])
}

export async function productSource(repo: RepoRef, source: string) {
  const requested = resolve(source)
  const [root, folder] = await Promise.all([realpath(repo.root), realpath(requested)])
  if (isWithin(join(root, ".qualitylayer"), folder) || isWithin(folder, root))
    throw new Error("Select a MakeKit folder outside the project's managed files.")
  return requested
}

type NextProduct = {
  files: WorkspaceFiles
  /** Runs inside the write transaction, so a source edited meanwhile stops it. */
  checkSource?: () => Promise<void>
}

async function restoredProduct(
  ctx: Ctx,
  repo: RepoRef,
  current: ProductLibraryStatus,
  copyId: string,
): Promise<Result<NextProduct>> {
  if (!current.copies.some(({ id }) => id === copyId))
    return held("The saved Product copy is unavailable.")
  return ok({ files: await copyFiles(ctx, await libraryDir(ctx, repo), copyId) })
}

function newProduct(name: string): Result<NextProduct> {
  if (!name.trim()) return err({ code: "bad_args", message: "Enter the Product name." })
  return ok({ files: localProduct({ name }) })
}

async function linkedProduct(
  ctx: Ctx,
  repo: RepoRef,
  input: { sourceDir: string; sourceRevision: string },
): Promise<Result<NextProduct>> {
  if (!(await isMakekitInstalled(ctx))) return held("Install MakeKit before linking a copy.")
  const preview = await previewMakekit(await productSource(repo, input.sourceDir))
  if (!preview.ok) return preview
  if (preview.data.revision !== input.sourceRevision)
    return held("The MakeKit folder changed. Preview it again.")
  const { sourceDir: folder, product } = preview.data
  const directory = await directoryIdentity(folder)
  const id = randomUUID()
  await writeSourcePath(ctx, repo, id, folder, { folder, directory, product: product.id })
  return ok({
    files: new Map([
      [PRODUCT_FILE, encode({ v: 1, id: product.id, name: product.name })],
      [CONTEXT_PATH, encode({ id, origin: "makekit", sourceKey: id, mode: "linked" })],
    ]),
    checkSource: async () => {
      const live = await readMakekitProduct(folder)
      if (live.revision !== input.sourceRevision || (await directoryIdentity(folder)) !== directory)
        throw new Error("The MakeKit folder changed. Preview it again.")
    },
  })
}

async function switchedProduct(
  ctx: Ctx,
  repo: RepoRef,
  current: ProductLibraryStatus,
  input: { sourceDir: string; sourceRevision: string },
): Promise<Result<NextProduct>> {
  const source = await productSource(repo, input.sourceDir)
  const canonical = await realpath(source)
  if (current.active?.sourceDir === canonical && current.active.mode !== "linked")
    return held("This MakeKit folder is already in use. Review updates to apply new records.")
  const plan = await planFreshMakekit(repo.root, source, input.sourceRevision)
  if (!plan.ok) return plan
  const { artifact } = plan.data.counts
  const id = randomUUID()
  await writeSourcePath(ctx, repo, id, canonical)
  const files: WorkspaceFiles = new Map()
  for (const [path, value] of plan.data.files)
    files.set(relative(repo.root, path).split(sep).join("/"), value)
  files.set(CONTEXT_PATH, encode({ id, origin: "makekit", artifact, sourceKey: id }))
  return ok({
    files,
    checkSource: async () => {
      const result = await previewMakekit(source)
      if (!result.ok || result.data.revision !== input.sourceRevision)
        throw new Error("The MakeKit folder changed. Preview it again.")
    },
  })
}

async function nextProduct(
  ctx: Ctx,
  repo: RepoRef,
  current: ProductLibraryStatus,
  input: ProductChange,
): Promise<Result<NextProduct>> {
  switch (input.action) {
    case "remove":
      return ok({ files: new Map() })
    case "restore":
      return restoredProduct(ctx, repo, current, input.copyId)
    case "new":
      return newProduct(input.name)
    case "link":
      return linkedProduct(ctx, repo, input)
    case "switch":
      return switchedProduct(ctx, repo, current, input)
  }
}

/** Why the reviewed change no longer applies to what is on disk. */
function refusal(current: ProductLibraryStatus, managed: number, input: ProductChange) {
  if (current.revision !== input.revision)
    return "The project's Product changed. Review it again before confirming."
  if (!current.active && managed > 0)
    return "This checkout contains incomplete Product files. Review them before continuing."
  if (input.action === "remove" && !current.active) return "This project has no active Product."
  if (input.action === "new" && (current.active || managed > 0))
    return "This checkout already has Product files. Review them before creating a Product."
  return null
}

const COPY_REASON: Record<ProductChange["action"], string> = {
  remove: "Removed",
  restore: "Replaced by saved copy",
  new: "Replaced",
  switch: "Switched",
  link: "Replaced by live link",
}

export function changeProduct(
  ctx: Ctx,
  repo: RepoRef,
  input: ProductChange,
): Promise<Result<ProductLibraryStatus>> {
  const { root } = repo
  return withProductLock(root, async () => {
    const previous = await readProductFiles(root)
    const current = await status(ctx, repo, previous)
    const refused = refusal(current, previous.size, input)
    if (refused) return held(refused)
    const next = await nextProduct(ctx, repo, current, input)
    if (!next.ok) return next
    const { files, checkSource } = next.data
    const artifact = managedDesign(files)
    await assertFreeDesign(root, artifact, previous)
    const replacements = new Map<string, string | null>()
    for (const path of previous.keys())
      if (!files.has(path)) replacements.set(join(root, path), null)
    for (const [path, value] of files) replacements.set(join(root, path), value)
    const assertUnchanged = async () => {
      if (fingerprint([...(await readProductFiles(root))]) !== current.revision)
        throw new Error("The project's Product changed. Review it again before confirming.")
      await assertFreeDesign(root, artifact, previous)
    }
    await writeImportTransaction(root, replacements, async () => {
      await checkSource?.()
      await assertUnchanged()
      await checkpoint(ctx, repo, previous, COPY_REASON[input.action])
      await assertUnchanged()
    })
    return ok(await status(ctx, repo, await readProductFiles(root)))
  })
}

export function initProductWithLibrary(
  _ctx: Ctx,
  repo: RepoRef,
  options: { name: string; brief?: string; defaultDesignArtifact?: string },
) {
  return withProductLock(repo.root, async () => {
    if ((await readProductFiles(repo.root)).size > 0)
      return held("This checkout already has Product files.")
    const files = localProduct(options)
    await writeImportTransaction(
      repo.root,
      new Map([...files].map(([path, value]) => [join(repo.root, path), value])),
      async () => {
        if ((await readProductFiles(repo.root)).size > 0)
          throw new Error("This checkout already has Product files.")
      },
    )
    return readProductWorkspace(repo.root)
  })
}
