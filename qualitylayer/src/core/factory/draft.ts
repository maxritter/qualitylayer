// The draft an agent changes when a person asks for a change to a factory. It lies in QualityLayer's
// home, so the repository holds nothing of it until Save, and Discard removes it whole:
//   projects/<id>/factory-drafts/<checkout>-<factory>/base.json        the files as the draft began
//   projects/<id>/factory-drafts/<checkout>-<factory>/<factory>/…      the working copy
import { dirname, join, relative } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  FactoryDiagnostic,
  FactoryDraftFile,
  FactoryDraftSaved,
  FactoryDraftState,
  FactorySpec,
} from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { assertSafeRuntimeId, resolveContainedPath } from "../factory-runtime/paths.ts"
import { projectRuntimeDir } from "../paths.ts"
import type { RunPurpose } from "../run/contracts.ts"
import { type RawTreeFile, readTreeFilesSafe } from "./components/digest.ts"
import { findFactoryFolder, repositoryFolder } from "./personal.ts"
import { personalDir } from "./personal-dir.ts"
import { validateFactoryFiles } from "./validator.ts"

export type DraftPlace = { projectId: string; checkoutId: string; root: string }
type Files = Record<string, RawTreeFile>

function holderDir(ctx: Ctx, projectId: string, checkoutId: string, factory: string): string {
  for (const id of [projectId, checkoutId, factory]) assertSafeRuntimeId(id, "factory draft id")
  return join(projectRuntimeDir(ctx, projectId), "factory-drafts", `${checkoutId}-${factory}`)
}

const holderOf = (ctx: Ctx, place: DraftPlace, factory: string) =>
  holderDir(ctx, place.projectId, place.checkoutId, factory)

/** The working copy a factory's agent edits; undefined for any other session. */
export function factoryDraftDirOf(ctx: Ctx, purpose: RunPurpose): string | undefined {
  if (purpose.kind !== "factory") return undefined
  return join(holderDir(ctx, purpose.project, purpose.checkout, purpose.factory), purpose.factory)
}

/** Where the factory lies now; one that is gone counts as the repository's. */
const liveFolder = async (ctx: Ctx, place: DraftPlace, factory: string) =>
  (await findFactoryFolder(ctx, place.root, factory)) ?? repositoryFolder(place.root, factory)

const liveFiles = async (ctx: Ctx, place: DraftPlace, factory: string): Promise<Files> =>
  (await findFactoryFolder(ctx, place.root, factory))?.files ?? {}

/** Write one file under `root`, never through a link, or remove it when `content` is null. */
export async function putFile(ctx: Ctx, root: string, relPath: string, content: string | null) {
  const path = resolveContainedPath(root, relPath, { allowMissingLeaf: true })
  if (content === null) return ctx.fs.remove(path)
  await ctx.fs.mkdir(dirname(path))
  await ctx.fs.atomicWrite(path, content)
}

const keepBase = (ctx: Ctx, holder: string, files: Files) =>
  ctx.fs.atomicWrite(join(holder, "base.json"), `${JSON.stringify(files)}\n`)

function changedFiles(base: Files, now: Files): FactoryDraftFile[] {
  const paths = [...new Set([...Object.keys(base), ...Object.keys(now)])].sort(byCode)
  return paths.flatMap((relPath) => {
    const before = base[relPath]
    const after = now[relPath]
    if (before?.sha256 === after?.sha256) return []
    return [{ relPath, before: before?.content ?? null, after: after?.content ?? null }]
  })
}

type OpenDraft = {
  holder: string
  folder: string
  base: Files
  now: Files
  files: FactoryDraftFile[]
}

/** The draft as it lies there; one that has not begun holds nothing. */
async function openDraft(ctx: Ctx, place: DraftPlace, factory: string): Promise<OpenDraft | null> {
  const holder = holderOf(ctx, place, factory)
  const kept = join(holder, "base.json")
  if (!(await ctx.fs.exists(kept))) return null
  const base = JSON.parse(await ctx.fs.readFile(kept)) as Files
  const folder = join(holder, factory)
  const { files: now } = await readTreeFilesSafe(ctx, folder)
  return { holder, folder, base, now, files: changedFiles(base, now) }
}

/**
 * The draft stands on the live files from here on: what it leaves alone reads as it does in the
 * repository, and what it changes is a change to that.
 */
async function standOnLive(ctx: Ctx, place: DraftPlace, factory: string, draft: OpenDraft) {
  const live = await liveFiles(ctx, place, factory)
  if (!live["factory.yaml"])
    throw new Error(`Factory "${factory}" is neither in this repository nor yours`)
  const own = new Set(draft.files.map((file) => file.relPath))
  for (const relPath of new Set([...Object.keys(draft.now), ...Object.keys(live)])) {
    if (own.has(relPath) || draft.now[relPath]?.sha256 === live[relPath]?.sha256) continue
    await putFile(ctx, draft.folder, relPath, live[relPath]?.content ?? null)
  }
  await keepBase(ctx, draft.holder, live)
}

/** The folder an agent works in: the draft that is there, or the live files when none has changes. */
export async function beginFactoryDraft(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
): Promise<string> {
  const open = await openDraft(ctx, place, factory)
  if (open && open.files.length > 0) return open.folder
  const holder = holderOf(ctx, place, factory)
  const folder = join(holder, factory)
  if (!open) {
    // Without its record, whatever lies there belongs to a draft that was discarded.
    await ctx.fs.remove(holder)
    await ctx.fs.mkdir(folder)
  }
  await standOnLive(ctx, place, factory, open ?? { holder, folder, base: {}, now: {}, files: [] })
  return folder
}

/** The person's own unsaved factory.yaml becomes the first change of the draft. */
export async function beginWithOwnYaml(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
  own: { yaml: string; digest: string | null },
): Promise<void> {
  const open = await openDraft(ctx, place, factory)
  if (open && open.files.length > 0)
    throw new Error("This factory already has a draft. Save or discard it first.")
  const live = (await liveFiles(ctx, place, factory))["factory.yaml"]
  if (live?.sha256 !== own.digest)
    throw new Error("factory.yaml changed on disk since your edit. Save it in YAML to compare.")
  await putFile(ctx, await beginFactoryDraft(ctx, place, factory), "factory.yaml", own.yaml)
}

/**
 * The repository's files moved on. A draft without changes takes them in; one with changes only when
 * the person has its agent merge them (`merge`), because Save then no longer stops at them.
 */
export async function followLiveFactory(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
  merge = false,
): Promise<void> {
  const draft = await openDraft(ctx, place, factory)
  if (draft && (merge || draft.files.length === 0)) await standOnLive(ctx, place, factory, draft)
}

async function validateDraft(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
  now: Files,
): Promise<{ valid: boolean; diagnostics: FactoryDiagnostic[]; spec: FactorySpec }> {
  const { relDir } = await liveFolder(ctx, place, factory)
  return validateFactoryFiles({
    id: factory,
    builtIn: false,
    relDir,
    rawFiles: now,
    ctx,
    checkoutRoot: place.root,
    // What the draft adds to a personal factory's own components counts before it is saved.
    scope: {
      projectId: place.projectId,
      checkoutId: place.checkoutId,
      ...(personalDir(relDir) === undefined
        ? {}
        : { personal: relative(ctx.home, join(holderOf(ctx, place, factory), factory)) }),
    },
  })
}

/** What the draft holds now; null without one. */
export async function readFactoryDraft(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
): Promise<FactoryDraftState | null> {
  const draft = await openDraft(ctx, place, factory)
  if (!draft) return null
  const { valid, diagnostics, spec } = await validateDraft(ctx, place, factory, draft.now)
  return {
    files: draft.files,
    valid,
    problems: diagnostics.filter((d) => d.severity === "error"),
    ...(valid ? { spec } : {}),
  }
}

/** Files that no longer read as they did when the draft began. */
function movedOn(files: readonly FactoryDraftFile[], base: Files, live: Files): string[] {
  return files
    .map((file) => file.relPath)
    .filter((relPath) => live[relPath]?.sha256 !== base[relPath]?.sha256)
}

/**
 * Write the draft where its factory lies, the repository or this computer. A file that changed there meanwhile stops it, unless the
 * person chose `over`. The draft then stands on what was saved, for a session that goes on.
 */
export async function saveFactoryDraft(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
  over: boolean,
): Promise<FactoryDraftSaved | null> {
  const draft = await openDraft(ctx, place, factory)
  if (!draft) return null
  const live = await liveFiles(ctx, place, factory)
  const moved = movedOn(draft.files, draft.base, live)
  if (moved.length > 0 && !over) return { moved }
  for (const { relPath } of draft.files) {
    const file = draft.now[relPath]
    if (file) live[relPath] = file
    else delete live[relPath]
  }
  const checked = await validateDraft(ctx, place, factory, live)
  if (!checked.valid) return { problems: checked.diagnostics.filter((d) => d.severity === "error") }
  const { root, dir } = await liveFolder(ctx, place, factory)
  for (const { relPath, after } of draft.files) await putFile(ctx, root, `${dir}/${relPath}`, after)
  await keepBase(ctx, draft.holder, draft.now)
  return { saved: true }
}

export async function discardFactoryDraft(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
): Promise<void> {
  await ctx.fs.remove(holderOf(ctx, place, factory))
}
