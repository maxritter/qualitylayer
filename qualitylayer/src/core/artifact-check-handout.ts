// What was handed to the fresh checks of a task's artifacts: the drafts, the helpers and their pictures.
import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { secondViewWidth } from "./artifact/check.ts"
import { takeStoredName } from "./artifact/stored-state.ts"
import { REVIEWS_DIR } from "./docs/names.ts"
import type { Task } from "./task/store.ts"

type Shot = { width: number; theme: "light" | "dark" }

const WIDE = 1440
const inBothThemes = (widths: readonly number[]): Shot[] =>
  widths.flatMap((width) => [
    { width, theme: "light" as const },
    { width, theme: "dark" as const },
  ])

/** The widths and themes a page is looked at in; `file` says whether it is a page of a task. */
export const shotsOf = (html: string, file: string): Shot[] =>
  inBothThemes([WIDE, secondViewWidth(WIDE, html, file)])

/** Every picture a check can have left, at whichever widths the page had then. */
const ANY_SHOTS = inBothThemes([WIDE, 1024, 680, 390])

/** An artifact's review, from the task folder. */
export const artifactReviewFile = (name: string): string => `${REVIEWS_DIR}/artifact-${name}.md`

export const offeredPath = (task: Pick<Task, "runtimeDir">) => {
  takeStoredName(task.runtimeDir, "design-checks.json", "artifact-checks.json")
  return join(task.runtimeDir, "artifact-checks.json")
}
/** The pictures of a check; a folder kept under the old name is renamed on the first look. */
export const picturesDir = (task: Pick<Task, "runtimeDir">) => {
  takeStoredName(task.runtimeDir, "design-checks", "artifact-checks")
  return join(task.runtimeDir, "artifact-checks")
}
const idsPath = (task: Pick<Task, "runtimeDir">) => {
  takeStoredName(task.runtimeDir, "design-check-ids.json", "artifact-check-ids.json")
  return join(task.runtimeDir, "artifact-check-ids.json")
}

async function checkIds(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<Record<string, string>> {
  try {
    return JSON.parse(await ctx.fs.readFile(idsPath(task))) as Record<string, string>
  } catch {
    return {}
  }
}

/** The artifact a check's helper read, by its id; null for any other helper. */
export async function artifactOfCheck(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  id: string,
): Promise<string | null> {
  return (await checkIds(ctx, task))[id] ?? null
}

/** What was handed out so far: each draft's digest, by its name. */
export async function offered(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<Record<string, string>> {
  try {
    const parsed: unknown = JSON.parse(await ctx.fs.readFile(offeredPath(task)))
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

export const pictureFile = (name: string, shot: Shot) => `${name}-${shot.width}-${shot.theme}.png`

async function clearPriorPictures(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  names: readonly string[],
): Promise<void> {
  const dir = picturesDir(task)
  const left = await ctx.fs.readdir(dir).catch(() => [] as string[])
  const stale = left.filter((file) =>
    names.some(
      (name) =>
        file.startsWith(`${name}--`) || ANY_SHOTS.some((s) => file === pictureFile(name, s)),
    ),
  )
  await Promise.all(stale.map((file) => ctx.fs.remove(join(dir, file)).catch(() => {})))
}

async function archivePriorReports(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "dir">,
  names: readonly string[],
  before: Record<string, string>,
): Promise<void> {
  for (const name of names) {
    const report = join(task.dir, artifactReviewFile(name))
    if (!(await ctx.fs.exists(report))) continue
    const earlier = join(
      task.dir,
      REVIEWS_DIR,
      `artifact-${name}.before-${before[name] ?? "unchecked"}.md`,
    )
    await ctx.fs.writeFile(earlier, await ctx.fs.readFile(report))
    await ctx.fs.remove(report)
  }
}

/**
 * The helpers are handed out: these pages are not handed out again until they change. A report a
 * check of an earlier version of the page left is kept beside, as `artifact-<name>.before-<digest>.md`,
 * so the one `plan draft` waits for is the check of the page as it stands.
 */
export async function noteArtifactChecksOffered(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "dir">,
  seen: Record<string, string>,
  ids: Record<string, string> = {},
): Promise<void> {
  const names = Object.keys(seen)
  if (names.length === 0) return
  // A fresh check starts from no pictures: one left by an earlier run would be taken for its own.
  await clearPriorPictures(ctx, task, names)
  await ctx.fs.mkdir(task.runtimeDir)
  if (Object.keys(ids).length > 0) {
    await ctx.fs.atomicWrite(
      idsPath(task),
      `${JSON.stringify({ ...(await checkIds(ctx, task)), ...ids })}\n`,
    )
  }
  const before = await offered(ctx, task)
  await archivePriorReports(ctx, task, names, before)
  await ctx.fs.atomicWrite(offeredPath(task), `${JSON.stringify({ ...before, ...seen })}\n`)
}
