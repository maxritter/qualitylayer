// What `open-shared` was asked: which page, where it goes and what it becomes.

import { resolve } from "node:path"
import { type RepoRef, resolveRepo } from "../../core/paths.ts"
import { SHARE_PAGE_MAX_BYTES } from "../../core/share/limits.ts"
import { readLink } from "../../core/share/read-link.ts"
import { shareRefused } from "../../core/share/refusal.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { listProjects } from "../../server/api-projects.ts"
import { type OpenPlace, placeIn } from "../../server/open-shared.ts"
import { projectHome } from "./artifact-shared.ts"
import { strictArgs } from "./shared.ts"

const OPEN_SHARED_USAGE =
  "qualitylayer open-shared <link|file.html> [--project <project or folder>] [--as plan|page] [--new-version | --copy] [--password-stdin] (a shared Plan starts a new task at Plan, unapproved; anything else, or --as page, becomes an artifact on this computer that Git does not see)"

export const bad = (message: string): Result<never> => err({ code: "bad_args", message })

export type Asked = {
  source: string
  project?: string
  as?: "plan" | "page"
  version?: "new" | "copy"
  password: boolean
}

export function readAsked(args: string[]): Result<Asked> {
  const read = strictArgs(args, OPEN_SHARED_USAGE, {
    values: ["project", "as"],
    switches: ["new-version", "copy", "password-stdin"],
  })
  if (!read.ok) return read
  const { words, values, on } = read.data
  const [source] = words
  const { as, project } = values
  const wrong = as !== undefined && as !== "plan" && as !== "page"
  if (source === undefined || wrong || (on("new-version") && on("copy")))
    return bad(`usage: ${OPEN_SHARED_USAGE}`)
  return ok({
    source,
    password: on("password-stdin"),
    ...(project ? { project } : {}),
    ...(as === "plan" || as === "page" ? { as } : {}),
    ...(on("new-version") ? { version: "new" } : on("copy") ? { version: "copy" } : {}),
  })
}

async function readFileSource(ctx: Ctx, source: string): Promise<Result<string>> {
  const path = resolve(ctx.env.cwd(), source)
  if (!/\.html?$/i.test(path)) return bad("Give a link, or the .html file you were sent.")
  try {
    if (!ctx.fs.readRegularFile) throw new Error("this file system cannot check it")
    return ok(new TextDecoder().decode(await ctx.fs.readRegularFile(path, SHARE_PAGE_MAX_BYTES)))
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT")
      return bad(`There is no file at ${path}.`)
    const why = cause instanceof Error ? cause.message : String(cause)
    return why.includes("oversized")
      ? shareRefused("too_large", "This page is larger than QualityLayer opens.")
      : bad(`${path} could not be read: ${why}`)
  }
}

export async function readSource(
  ctx: Ctx,
  { source, password }: Pick<Asked, "source" | "password">,
  readStdin: () => Promise<Uint8Array>,
): Promise<Result<string>> {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(source)) return readFileSource(ctx, source)
  const given = password ? new TextDecoder().decode(await readStdin()).trim() : undefined
  const read = await readLink(ctx, source, given)
  return !read.ok && read.error.code === "share_refused" && read.error.reason === "password"
    ? shareRefused("password", `${read.error.message} Pipe it in with --password-stdin.`)
    : read
}

/** This repository, or the project named by its id, its name or its folder. */
export async function placeOf(ctx: Ctx, named: string | undefined): Promise<Result<OpenPlace>> {
  const placed = (repo: RepoRef) => ok({ repo, home: projectHome(repo) })
  if (named === undefined) {
    const here = await resolveRepo(ctx)
    return here.ok ? placed(here.data) : here
  }
  const known = (await listProjects(ctx)).find(({ id, name }) => id === named || name === named)
  if (known === undefined) {
    const cwd = resolve(ctx.env.cwd(), named)
    const folder = await resolveRepo({ ...ctx, env: { ...ctx.env, cwd: () => cwd } })
    return folder.ok ? placed(folder.data) : bad(`There is no project "${named}" here.`)
  }
  return placeIn(ctx, known.id)
}
