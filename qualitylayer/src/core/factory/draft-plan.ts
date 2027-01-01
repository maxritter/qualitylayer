// What `factory plan` compares: a draft with the factory it changes, or without changes in one the files as they lie
// here with the last commit. Where Git has none, the version the person last accepted stands in.

import type { Ctx } from "../../ctx.ts"
import type { FactoryDiagnostic } from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { lastAccepted } from "./accepted.ts"
import { type Allowed, allowedBy, type Definition, givenUp } from "./allowed.ts"
import { computeRecordTreeDigest, type RawTreeFile, sha256Text } from "./components/digest.ts"
import {
  type DraftPlace,
  definitionOf,
  draftBegun,
  readFactoryDraft,
  savedDraftAllows,
} from "./draft.ts"
import { type FactoryFolder, findFactoryFolder } from "./personal.ts"
import { personalDir } from "./personal-dir.ts"
import { type ValidatedFactory, validateFactoryFiles } from "./validator.ts"

type Files = Record<string, RawTreeFile>
export type FactoryPlan = {
  /** What was compared with what, as the sentence over the answer names it. */
  compared: string
  draft: boolean
  /** Files that differ. */
  files: string[]
  valid: boolean
  problems: readonly FactoryDiagnostic[]
  allows: Allowed
  /** The person has not agreed to what it takes from them yet. */
  needsWords: boolean
  digest: string
}

/** The factory's folder as the last commit has it; null where no commit holds it. */
async function committedFiles(ctx: Ctx, root: string, dir: string): Promise<Files | null> {
  const listed = await ctx.git.run(root, ["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", dir])
  const paths = listed.code === 0 ? listed.stdout.split("\0").filter(Boolean) : []
  const read = await Promise.all(
    paths.map(async (path): Promise<[string, RawTreeFile]> => {
      const { stdout: content } = await ctx.git.run(root, ["show", `HEAD:${path}`])
      return [path.slice(dir.length + 1), { content, sha256: sha256Text(content) }]
    }),
  )
  return read.some(([path]) => path === "factory.yaml") ? Object.fromEntries(read) : null
}

const NOTHING: Allowed = { looser: [], stricter: [], unjudged: [] }

async function draftPlan(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
): Promise<FactoryPlan | null> {
  const draft = await readFactoryDraft(ctx, place, factory)
  if (!draft) return null
  // The App keeps an empty one behind a session that changed nothing: nobody asks about that.
  const began = await draftBegun(ctx, place, factory)
  if (draft.files.length === 0 && !began?.by) return null
  const allows = await savedDraftAllows(ctx, place, factory)
  return {
    compared: "the draft with the factory as it is",
    draft: true,
    files: draft.files.map(({ relPath }) => relPath),
    valid: draft.valid && allows !== null,
    problems: draft.problems,
    allows: allows ?? NOTHING,
    needsWords: givenUp(allows?.looser ?? []).length > 0,
    digest: sha256Text(JSON.stringify(draft.files)),
  }
}

const reading =
  (ctx: Ctx, place: DraftPlace, factory: string, { relDir }: FactoryFolder) =>
  (files: Files): Promise<ValidatedFactory> =>
    validateFactoryFiles({
      ...{ id: factory, builtIn: false, saved: true, relDir },
      ...{ rawFiles: files, ctx, checkoutRoot: place.root },
      scope: { projectId: place.projectId, checkoutId: place.checkoutId },
    })

type Committed = { files: Files; definition: Definition }

/** The factory as the last commit has it; null where no commit holds one that loads. */
async function committed(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
  folder: FactoryFolder,
): Promise<Committed | null> {
  if (personalDir(folder.relDir) !== undefined) return null
  const files = await committedFiles(ctx, place.root, folder.dir)
  const read = files && (await reading(ctx, place, factory, folder)(files))
  return files && read?.valid ? { files, definition: definitionOf(read) } : null
}

/**
 * What an agent's start gives up with this factory as it lies here now, beside the version the person
 * last accepted in this repository, or the committed one while no task ever started with it.
 */
export async function givenUpSince(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
): Promise<string[]> {
  const folder = await findFactoryFolder(ctx, place.root, factory)
  if (!folder) return []
  const before =
    (await lastAccepted(ctx, { projectId: place.projectId, factoryId: factory })) ??
    (await committed(ctx, place, factory, folder))?.definition
  if (!before) return []
  const now = await reading(ctx, place, factory, folder)(folder.files)
  // One that does not load starts nothing, and the start says why.
  return now.valid ? givenUp(allowedBy(before, definitionOf(now)).looser) : []
}

/** Null when no factory is called so here. */
export async function planFactory(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
): Promise<FactoryPlan | null> {
  const draft = await draftPlan(ctx, place, factory)
  if (draft) return draft
  const folder = await findFactoryFolder(ctx, place.root, factory)
  if (!folder) return null
  const now = await reading(ctx, place, factory, folder)(folder.files)
  const was = await committed(ctx, place, factory, folder)
  const before =
    was?.definition ?? (await lastAccepted(ctx, { projectId: place.projectId, factoryId: factory }))
  const paths = new Set([...Object.keys(was?.files ?? {}), ...Object.keys(folder.files)])
  return {
    compared: was
      ? "its files with the last commit"
      : before
        ? "its files with the version last used here"
        : "its files with nothing: it is new here",
    draft: false,
    files: [...paths]
      .filter((path) => was?.files[path]?.sha256 !== folder.files[path]?.sha256)
      .sort(byCode),
    valid: now.valid,
    problems: now.diagnostics.filter((each) => each.severity === "error"),
    allows: now.valid ? allowedBy(before, definitionOf(now)) : NOTHING,
    needsWords: (await givenUpSince(ctx, place, factory)).length > 0,
    digest: computeRecordTreeDigest(folder.files),
  }
}
