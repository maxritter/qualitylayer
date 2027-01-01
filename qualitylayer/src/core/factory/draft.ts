// The draft an agent changes when a person asks for a change to a factory. It lies in QualityLayer's
// home, so the repository holds nothing of it until Save, and Discard removes it whole:
//   projects/<id>/factory-drafts/<checkout>-<factory>/base.json        the files as the draft began
//   projects/<id>/factory-drafts/<checkout>-<factory>/begun.json       when, and the agent session that began it
//   projects/<id>/factory-drafts/<checkout>-<factory>/<factory>/…      the working copy
import { dirname, join, relative } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  FactoryDraftFile,
  FactoryDraftSaved,
  FactoryDraftState,
  FactorySpec,
} from "../../factory-contracts.ts"
import type { NativeAgent } from "../agents/ids.ts"
import { byCode } from "../code-order.ts"
import { assertSafeRuntimeId, resolveContainedPath } from "../factory-runtime/paths.ts"
import { projectRuntimeDir } from "../paths.ts"
import type { RunPurpose } from "../run/contracts.ts"
import { lastAccepted } from "./accepted.ts"
import { type Allowed, allowedBy, type Definition } from "./allowed.ts"
import { type RawTreeFile, readTreeFilesSafe } from "./components/digest.ts"
import { loadFactoryForCheckout } from "./discovery.ts"
import { findFactoryFolder, repositoryFolder } from "./personal.ts"
import { personalDir } from "./personal-dir.ts"
import { type ValidatedFactory, validateFactoryFiles } from "./validator.ts"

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

/** When a draft began, and the session outside the App's own that began it. */
export type DraftBegun = { at: number; by: { agent: NativeAgent; session: string } | null }

const begunPath = (holder: string) => join(holder, "begun.json")

/** Null without a draft, and for one from before 16.3. */
export async function draftBegun(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
): Promise<DraftBegun | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(begunPath(holderOf(ctx, place, factory))))
  } catch {
    return null
  }
}

/** The folder an agent works in: the draft that is there, or the live files when none has changes. */
export async function beginFactoryDraft(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
  by: DraftBegun["by"] = null,
): Promise<string> {
  const open = await openDraft(ctx, place, factory)
  if (open && open.files.length > 0) return open.folder
  const holder = holderOf(ctx, place, factory)
  const folder = join(holder, factory)
  if (!open) {
    // Without its record, whatever lies there belongs to a draft that was discarded.
    await ctx.fs.remove(holder)
    await ctx.fs.mkdir(folder)
    const begun: DraftBegun = { at: ctx.clock.now(), by }
    await ctx.fs.atomicWrite(begunPath(holder), `${JSON.stringify(begun)}\n`)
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
): Promise<ValidatedFactory> {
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

/** A factory as it was read, ready to be compared. */
export const definitionOf = ({
  spec,
  files,
}: Pick<ValidatedFactory, "spec" | "files">): Definition => ({
  spec,
  files: Object.fromEntries(Object.entries(files).map(([path, { sha256 }]) => [path, sha256])),
})

/** The factory as it lies here; one with a mistake cannot be compared, so the last accepted one stands in. */
export async function liveDefinition(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
): Promise<Parameters<typeof allowedBy>[0]> {
  const ref = { ...place, factoryId: factory }
  const live = await loadFactoryForCheckout(ctx, place.root, ref).catch(() => null)
  if (live?.spec.valid) return definitionOf(live)
  return place.projectId === "" ? null : lastAccepted(ctx, ref)
}

/** Files that no longer read as they did when the draft began. */
function movedOn(files: readonly FactoryDraftFile[], base: Files, live: Files): string[] {
  return files
    .map((file) => file.relPath)
    .filter((relPath) => live[relPath]?.sha256 !== base[relPath]?.sha256)
}

/** The live files with the draft's changes laid over them: what a save leaves there. */
async function savedFiles(ctx: Ctx, place: DraftPlace, factory: string, draft: OpenDraft) {
  const files = await liveFiles(ctx, place, factory)
  const moved = movedOn(draft.files, draft.base, files)
  for (const { relPath } of draft.files) {
    const file = draft.now[relPath]
    if (file) files[relPath] = file
    else delete files[relPath]
  }
  return { files, moved }
}

const errorsOf = ({ diagnostics }: ValidatedFactory) =>
  diagnostics.filter(({ severity }) => severity === "error")

/** The draft as its save would leave the factory: the one reading behind plan, validate, show and save. */
export async function draftAsSaved(ctx: Ctx, place: DraftPlace, factory: string) {
  const draft = await openDraft(ctx, place, factory)
  if (!draft) return null
  const { files, moved } = await savedFiles(ctx, place, factory, draft)
  const checked = await validateDraft(ctx, place, factory, files)
  const problems = errorsOf(checked)
  const { root, dir } = await liveFolder(ctx, place, factory)
  const own = new Set(draft.files.map(({ relPath }) => relPath))
  // One in a file the draft leaves alone is nowhere to be found in the draft's folder.
  for (const each of problems) {
    const [file = ""] = each.file.split("#")
    if (files[file] && !own.has(file))
      each.hint = `It is not in the draft: ${join(root, dir, file)}`
  }
  return { draft, moved, checked, problems }
}

/** What a save of the draft would allow from then on; null while it cannot be saved. */
export async function savedDraftAllows(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
): Promise<(Allowed & { after: FactorySpec }) | null> {
  const read = await draftAsSaved(ctx, place, factory)
  if (!read?.checked.valid) return null
  const live = await liveDefinition(ctx, place, factory)
  return { ...allowedBy(live, definitionOf(read.checked)), after: read.checked.spec }
}

/** What the draft holds now, and what it allows that the factory does not; null without one. */
export async function readFactoryDraft(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
): Promise<FactoryDraftState | null> {
  const read = await draftAsSaved(ctx, place, factory)
  if (!read) return null
  const { draft, checked, problems } = read
  const { valid, spec } = checked
  const live = valid ? await liveDefinition(ctx, place, factory) : null
  return {
    ...{ files: draft.files, valid, problems },
    ...(valid ? { spec, looser: allowedBy(live, definitionOf(checked)).looser } : {}),
  }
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
  const read = await draftAsSaved(ctx, place, factory)
  if (!read) return null
  const { draft, moved, checked, problems } = read
  if (moved.length > 0 && !over) return { moved }
  if (!checked.valid) return { problems }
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
