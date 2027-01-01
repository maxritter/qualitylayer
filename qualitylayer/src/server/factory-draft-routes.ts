// `POST /api/factories/commit`: writes a reviewed draft where its factory lies, unless its files moved on.

import { dirname } from "node:path"
import { noteAccepted } from "../core/factory/accepted.ts"
import { allowedBy, givenUp, type Loosening } from "../core/factory/allowed.ts"
import { followLiveFactory, liveDefinition } from "../core/factory/draft.ts"
import { factoryEngine } from "../core/factory/index.ts"
import { draftedFolder, NOT_IN_GIT, type OwnFolder } from "../core/factory/personal.ts"
import { personalDir } from "../core/factory/personal-dir.ts"
import { resolveContainedPath } from "../core/factory-runtime/paths.ts"
import type { Ctx } from "../ctx.ts"
import {
  type FactoryDraftPayload,
  type FactoryRef,
  STANDARD_FACTORY_ID,
} from "../factory-contracts.ts"
import { computeGitVisibility } from "./factory-git-visibility.ts"
import {
  assertValidRepoItemName,
  errJson,
  forbiddenWatchOnly,
  okJson,
  resolveCheckout,
  sha256,
} from "./factory-helpers.ts"
import type { FactoryRouteDeps } from "./factory-routes.ts"
import { body } from "./http-result.ts"

/**
 * The refusal where a save takes an approval or a review from the person and no browser of theirs asks for
 * it: an agent has this computer's key as well, and passes on their words on the command line.
 */
export function theirsToSave(
  { humanSessionId }: FactoryRouteDeps,
  factory: string,
  looser: readonly Loosening[],
): Response | null {
  const less = givenUp(looser)
  if (less.length === 0 || humanSessionId !== null) return null
  return errJson(
    403,
    "not_owner",
    `Only the person gives up ${new Intl.ListFormat("en").format(less)}. They save it in the QualityLayer App, or say so in your chat: \`qualitylayer factory draft save ${factory} --asked "<their exact words>"\`.`,
  )
}

/** Where the draft's factory is looked for; without a project only the person's own is changed. */
async function checkoutOf(ctx: Ctx, { ref, baseTreeDigest }: FactoryDraftPayload) {
  if (ref.projectId !== "") return resolveCheckout(ctx, ref.projectId, ref.checkoutId)
  const folder = await draftedFolder(ctx, ctx.home, { ref, baseTreeDigest })
  return personalDir(folder.relDir) === undefined
    ? null
    : { projectId: "", checkoutId: "", root: ctx.home }
}

async function draftFactory(
  deps: FactoryRouteDeps,
  draft: FactoryDraftPayload,
): Promise<Response | { ref: FactoryRef; root: string }> {
  if (!draft?.ref || !Array.isArray(draft.files)) {
    return errJson(400, "bad_args", "Expected a FactoryDraftPayload.")
  }
  const checkout = await checkoutOf(deps.ctx, draft)
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const ref: FactoryRef = {
    projectId: checkout.projectId,
    checkoutId: checkout.checkoutId,
    factoryId: draft.ref.factoryId,
  }
  if (ref.factoryId === STANDARD_FACTORY_ID || ref.factoryId.startsWith("ql/")) {
    return errJson(
      400,
      "bad_args",
      "Built-in factories cannot be edited in place; copy or eject first.",
    )
  }
  return { ref, root: checkout.root }
}

/** Optimistic concurrency check: every file's `expectedDigest` is verified before anything is written. */
async function draftTargets(
  ctx: Ctx,
  { root, dir }: OwnFolder,
  files: FactoryDraftPayload["files"],
) {
  const conflicts: Array<{ relPath: string; diskDigest: string; diskContent: string }> = []
  const resolvedTargets: Array<{ abs: string; relPath: string; content: string }> = []
  for (const file of files) {
    const abs = resolveContainedPath(root, `${dir}/${file.relPath}`, { allowMissingLeaf: true })
    const exists = await ctx.fs.exists(abs)
    const diskContent = exists ? await ctx.fs.readFile(abs) : ""
    const diskDigest = exists ? sha256(diskContent) : ""
    const expected = file.expectedDigest ?? ""
    if (diskDigest !== expected) {
      conflicts.push({ relPath: file.relPath, diskDigest, diskContent })
    }
    resolvedTargets.push({ abs, relPath: file.relPath, content: file.content })
  }
  return { conflicts, resolvedTargets }
}

/** What the draft makes of the factory, once it is valid and whoever saves it may. */
async function draftToSave(
  deps: FactoryRouteDeps,
  draft: FactoryDraftPayload,
  place: FactoryRef & { root: string },
  factory: string,
) {
  const { valid, spec, diagnostics } = await factoryEngine.validateFactoryDraft(deps.ctx, draft)
  if (!valid || !spec) {
    return errJson(422, "validation_failed", "Factory draft failed validation.", { diagnostics })
  }
  const { looser } = allowedBy(await liveDefinition(deps.ctx, place, factory), { spec })
  return theirsToSave(deps, factory, looser) ?? { spec, takesSomething: givenUp(looser).length > 0 }
}

export async function handleCommitDraft(
  deps: FactoryRouteDeps,
  request: Request,
): Promise<Response> {
  if (!deps.mayChange) return forbiddenWatchOnly()
  const draft = (await body(request)) as unknown as FactoryDraftPayload
  const factory = await draftFactory(deps, draft)
  if (factory instanceof Response) return factory
  const { ref } = factory

  const factoryName = ref.factoryId.replace(/^local\//, "")
  assertValidRepoItemName(factoryName)
  const place = { ...ref, root: factory.root }
  const made = await draftToSave(deps, { ...draft, ref }, place, factoryName)
  if (made instanceof Response) return made
  const folder = await draftedFolder(deps.ctx, factory.root, draft)
  const { conflicts, resolvedTargets } = await draftTargets(deps.ctx, folder, draft.files)

  if (conflicts.length > 0) {
    return Response.json(
      { ok: false, conflict: true, conflicts },
      { status: 409, headers: { "cache-control": "no-store" } },
    )
  }

  for (const target of resolvedTargets) {
    await deps.ctx.fs.mkdir(dirname(target.abs))
    await deps.ctx.fs.atomicWrite(target.abs, target.content)
  }
  if (ref.projectId !== "") {
    await followLiveFactory(deps.ctx, place, factoryName)
    if (made.takesSomething) await noteAccepted(deps.ctx, ref, made.spec)
  }

  const reloaded = await factoryEngine.loadFactory(deps.ctx, ref)
  const relPaths = resolvedTargets.map((t) => `${folder.relDir}/${t.relPath}`)
  const gitVisibility =
    personalDir(folder.relDir) === undefined
      ? await computeGitVisibility(deps.ctx, factory.root, relPaths)
      : NOT_IN_GIT
  deps.onMutated?.()
  return okJson({
    saved: true,
    treeDigest: reloaded.treeDigest,
    spec: reloaded.spec,
    gitVisibility,
  })
}
