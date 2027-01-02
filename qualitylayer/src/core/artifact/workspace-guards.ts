import { dirname, sep } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { readComments } from "../gate/comments.ts"
import { ARTIFACT_SOURCE_MAX_BYTES, ARTIFACT_SOURCE_TOO_LARGE } from "../home-caps.ts"
import { readTeamComments } from "../team/comments.ts"
import { lastingDocOf } from "./format.ts"
import { LASTING_FIXED } from "./lasting-home.ts"
import { guardPage } from "./page-lock.ts"
import { reviewHolder, sameArtifact } from "./review-holder.ts"
import type { ArtifactHome } from "./store.ts"
import {
  type ArtifactMutation,
  artifactAnchor,
  boundedRead,
  type SiblingWrite,
  safeArtifactPath,
  sourceRevision,
} from "./workspace.ts"
import { requireUnreferenced } from "./workspace-adopt.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

/** A lasting artifact's page takes a new text here; its name and place are the Library's. */
export function lastingRefusal(
  home: ArtifactHome,
  file: string,
  action: ArtifactMutation["action"],
) {
  if (lastingDocOf(file) === null) return null
  if (home.scope !== "project" || home.lasting?.fixed !== false) return bad(LASTING_FIXED)
  return ["write", "restore", "undoRestore"].includes(action)
    ? null
    : bad("Rename, duplicate or delete this artifact in the Library.")
}

async function validateSiblings(
  ctx: Ctx,
  home: ArtifactHome,
  path: string,
  siblings: SiblingWrite[],
): Promise<Result<void>> {
  const anchor = artifactAnchor(home)
  for (const sibling of siblings) {
    if (!sibling.path.startsWith(`${dirname(path)}${sep}`))
      return bad("A linked file must sit in the artifact's folder")
    await safeArtifactPath(ctx, anchor, sibling.path)
    const now = await boundedRead(ctx, sibling.path, 4 * 1024 * 1024).catch(() => null)
    if (now === null || sourceRevision(now) !== sibling.expectedSha)
      return bad(
        `${sibling.path.slice(dirname(path).length + 1)} changed since it was read. Nothing was written; check the tokens again.`,
      )
  }
  return ok(undefined)
}

async function checkRenameComments(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
): Promise<Result<void>> {
  const own = await readComments(ctx, await reviewHolder(ctx, home))
  const team = home.scope === "task" ? await readTeamComments(ctx, home) : []
  return own.some((c) => !c.artifactReviewTrash && sameArtifact(c.doc, file)) ||
    team.some((c) => sameArtifact(c.doc, file))
    ? bad(
        "Comments refer to this filename. Change the title instead, or duplicate the artifact and keep the original.",
      )
    : ok(undefined)
}

export type GuardInput = {
  ctx: Ctx
  home: ArtifactHome
  file: string
  path: string
  change: ArtifactMutation
  html: string
  /** The file is there already. */
  exists: boolean
}

function wholePage(change: ArtifactMutation, html: string): Result<void> {
  if (Buffer.byteLength(html) > ARTIFACT_SOURCE_MAX_BYTES) return bad(ARTIFACT_SOURCE_TOO_LARGE)
  return change.action !== "delete" && !/<html\b/i.test(html)
    ? bad("An artifact must be a complete HTML page")
    : ok(undefined)
}

export async function validateMutationGuards(input: GuardInput): Promise<Result<SiblingWrite[]>> {
  const { ctx, home, file, path, change, html } = input
  const whole = wholePage(change, html)
  if (!whole.ok) return whole
  const free = await guardPage(ctx, home, file, input)
  if (!free.ok) return free
  if (change.action === "delete" || change.action === "rename")
    await requireUnreferenced(ctx, home, file)
  if (change.action === "rename") {
    const commentsOk = await checkRenameComments(ctx, home, file)
    if (!commentsOk.ok) return commentsOk
  }
  const siblings = change.action === "write" ? (change.siblings ?? []) : []
  const siblingsOk = await validateSiblings(ctx, home, path, siblings)
  return siblingsOk.ok ? ok(siblings) : siblingsOk
}
