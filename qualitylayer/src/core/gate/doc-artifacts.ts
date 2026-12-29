import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { parseArtifactReference } from "../artifact/reference.ts"
import { artifactReferenceRevision } from "../artifact/reference-source.ts"
import type { Frontmatter } from "../docs/frontmatter.ts"
import { parseMarkers } from "../docs/markers.ts"
import { agentFileOf, folderDoc, roleOf } from "../docs/names.ts"
import { artifactPath, extractFences } from "../docs/visuals.ts"
import { planPictureDigest, planPictureRefs } from "../plan-assets.ts"
import { lookAtStopPage } from "../stop/page.ts"
import { PAGE_FIELD, type PageStamp, readPageStamp } from "../stop/page-stamp.ts"
import { planStop } from "../stop/stops.ts"
import type { Task } from "../task/store.ts"
import { digest } from "./build-paths.ts"

async function fenceArtifacts(ctx: Ctx, task: Task, body: string): Promise<[string, string][]> {
  const out: [string, string][] = []
  for (const fence of extractFences(body)) {
    if (fence.kind !== "artifact") continue
    const parsed = artifactPath(fence)
    if (!("path" in parsed)) continue
    const file = join(task.dir, parsed.path)
    const rev = (await ctx.fs.exists(file)) ? digest(await ctx.fs.readFile(file)) : "missing"
    out.push([parsed.path, rev])
  }
  return out
}

async function markerArtifacts(ctx: Ctx, task: Task, body: string): Promise<[string, string][]> {
  const out: [string, string][] = []
  for (const marker of parseMarkers(body).markers) {
    const named = marker.name === "artifact" ? marker.args[0] : undefined
    // Existing bare-name approvals keep their recorded revision. New explicit/focused references
    // bind the complete registered source and dependencies, rather than silently following edits.
    if (!named || (!named.includes("/") && !named.includes("#"))) continue
    const reference = parseArtifactReference(named)
    if (!reference) continue
    const revision = await artifactReferenceRevision(
      ctx,
      { taskDir: task.dir, repoRoot: task.repoRoot },
      reference,
    ).catch(() => null)
    out.push([named, revision ?? "unavailable"])
  }
  return out
}

/**
 * The Plan's drawn page, bound with the Plan it shows. Nothing is added without one, so a Plan
 * approved before there were pages keeps its digest. A page drawn after an approval that had none is
 * no change of what was approved; one that is missing here (another computer) counts as approved, and
 * one that is here and cannot be shown any more does not.
 */
async function planPage(ctx: Ctx, task: Task, fields: Frontmatter): Promise<PageStamp | null> {
  const stamped = fields.approved === true ? readPageStamp(fields[PAGE_FIELD]) : null
  if (fields.approved === true && stamped === null) return null
  const stop = await planStop(ctx, task)
  if (stop === null) return stamped
  const { page, file } = await lookAtStopPage(ctx, task, stop.id)
  if (page !== null || stamped === null || file === undefined) return page ?? stamped
  return { file, digest: "cannot be shown" }
}

export async function documentArtifacts(
  ctx: Ctx,
  task: Task,
  name: string,
  {
    markdown,
    body,
    fields,
    page,
  }: {
    markdown: string
    body: string
    fields: Frontmatter
    /** The page to bind instead of the one on disk; null binds none. */
    page?: PageStamp | null | undefined
  },
): Promise<[string, string][]> {
  const artifacts: [string, string][] = [
    ...(await fenceArtifacts(ctx, task, body)),
    ...(await markerArtifacts(ctx, task, body)),
  ]
  // A Plan shows each artifact's picture, linked in QualityLayer's own marker text, which the
  // digest leaves out: the approval binds the picture's bytes instead.
  if (name === folderDoc("plan")) {
    for (const ref of planPictureRefs(markdown))
      artifacts.push([`picture:${ref}`, await planPictureDigest(ctx, task, ref)])
  }
  if (name === folderDoc("plan")) {
    const bound = page === undefined ? await planPage(ctx, task, fields) : page
    if (bound !== null) artifacts.push([`page:${bound.file}`, bound.digest])
  }
  return artifacts
}

/**
 * Until version 17: the step's agents' file, which an approval given under 16.0 covers beside the
 * document. The agents' files are notes since, and expire nothing.
 */
export async function agentsFileArtifact(
  ctx: Ctx,
  task: Task,
  name: string,
): Promise<[string, string][]> {
  const role = roleOf(name)
  const agents = role === null ? null : join(task.dir, agentFileOf(role))
  if (role === null || agents === null || !(await ctx.fs.exists(agents))) return []
  return [[`agents:${agentFileOf(role)}`, digest(await ctx.fs.readFile(agents))]]
}
