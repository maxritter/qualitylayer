import { lstat, mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { ok, type Result } from "../../ctx.ts"
import {
  DESIGN_ENTRY,
  type DraftOn,
  LASTING_CONFIG,
  PROJECT_ARTIFACTS,
  TASK_ARTIFACTS,
  withMeta,
  withTitle,
} from "./format.ts"
import {
  type CopyLastingTarget,
  collectBaseBlobs,
  type DraftOnInput,
  resolveCopyTarget,
  resolveDraftRels,
} from "./lasting-draft-source.ts"
import { appearing, bad, copyInto, failure, type WriteTask } from "./lasting-files.ts"
import { addSourceAuthoring } from "./source-authoring.ts"

type LastingSource = Extract<Awaited<ReturnType<typeof resolveCopyTarget>>, { ok: true }>["data"]
type Names = Pick<DraftOnInput, "title" | "purpose">

async function renamePage(path: string, { title, purpose }: Names): Promise<void> {
  if (title === undefined && purpose === undefined) return
  let html = await readFile(path, "utf8")
  if (title !== undefined) html = withTitle(html, title)
  if (purpose !== undefined) html = withMeta(html, "description", purpose)
  await writeFile(path, html)
}

/** The draft's own `artifact.json`; a design carries its title and purpose there, a page in its HTML. */
const draftConfig = (
  { read, isDesign }: LastingSource,
  { title, purpose }: Names,
  held: { entry: string; draftOn: DraftOn },
) =>
  isDesign
    ? {
        v: 1,
        kind: "design",
        title: title ?? read.config.title,
        purpose: purpose ?? read.config.purpose,
        ...held,
      }
    : { v: 1, ...held }

async function copyLasting(
  target: CopyLastingTarget,
): Promise<Result<{ draft: string; file: string; draftOn: DraftOn; copied: string[] }>> {
  const resolved = await resolveCopyTarget(target)
  if (!resolved.ok) return resolved
  const { read, asked, draft, isDesign } = resolved.data
  const rels = await resolveDraftRels(read.dir, isDesign ? [] : asked)
  if (!rels.ok) return rels
  const base = await collectBaseBlobs(read.dir, rels.data)
  // One page is the draft's page; several are the draft's own pages, which record no single one.
  const page = !isDesign && asked.length === 1 ? asked[0] : undefined
  const entry = isDesign ? DESIGN_ENTRY : (asked[0] ?? read.pages[0] ?? "index.html")
  const draftOn: DraftOn = {
    artifact: target.input.artifact,
    project: target.project,
    ...(page !== undefined ? { page } : {}),
    base,
  }
  try {
    await mkdir(target.artifacts, { recursive: true })
    await appearing(join(target.artifacts, draft), async (staging) => {
      await copyInto(read.dir, staging, rels.data)
      if (!isDesign) {
        await renamePage(join(staging, entry), target.input)
        await addSourceAuthoring(staging, rels.data)
      }
      const cfg = draftConfig(resolved.data, target.input, { entry, draftOn })
      await writeFile(join(staging, LASTING_CONFIG), `${JSON.stringify(cfg, null, 2)}\n`)
    })
  } catch (cause) {
    return failure(cause)
  }
  return ok({ draft, file: `${target.prefix}/${draft}/${entry}`, draftOn, copied: rels.data })
}

/**
 * Copy a lasting artifact (or one page and the files it uses) into the task's `artifacts/<draft>/` and
 * record in the draft's `artifact.json` what it was copied from: `draftOn: { artifact, project, page?,
 * base }`, `base` holding the git blob id of each page as copied. The lasting artifact is read in the
 * task's checkout unless `from` names another project's.
 */
export async function draftOnArtifact(
  task: Pick<WriteTask, "dir" | "repoRoot" | "repoId">,
  input: DraftOnInput,
  from?: { root: string; project: string },
): Promise<Result<{ draft: string; file: string; draftOn: DraftOn; copied: string[] }>> {
  return copyLasting({
    root: from?.root ?? task.repoRoot,
    project: from?.project ?? task.repoId,
    input,
    artifacts: join(task.dir, TASK_ARTIFACTS),
    prefix: TASK_ARTIFACTS,
    owner: "this task",
  })
}

/** A personal project copy keeps its ancestry without creating or approving a workflow task. */
export async function copyLastingToProject(root: string, project: string, input: DraftOnInput) {
  for (const dir of [root, join(root, "docs"), join(root, PROJECT_ARTIFACTS)]) {
    const entry = await lstat(dir).catch(() => null)
    if (entry && (!entry.isDirectory() || entry.isSymbolicLink()))
      return bad("Personal artifact folders must be real repository folders, not symbolic links")
  }
  return copyLasting({
    root,
    project,
    input,
    artifacts: join(root, PROJECT_ARTIFACTS),
    prefix: PROJECT_ARTIFACTS,
    owner: "this project",
  })
}
