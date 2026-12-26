import { readdir, realpath, stat } from "node:fs/promises"
import { dirname, isAbsolute, join } from "node:path"
import { currentBranch } from "../core/git/repo.ts"
import { resolveRepo } from "../core/paths.ts"
import { registerProject } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { listProjects, registeredProjects } from "./api.ts"

export type ProjectFolder = {
  path: string
  parent: string | null
  directories: { name: string; path: string }[]
  truncated: boolean
  checkout: string | null
  /** The checked-out branch; absent for a detached HEAD or a folder outside Git. */
  branch?: string
  canInitialize: boolean
}

export type FolderPick =
  | { kind: "cancelled" }
  | { kind: "selected"; folder: Pick<ProjectFolder, "path" | "checkout" | "canInitialize"> }

export type KnownProjectFolders = {
  folders: { path: string; available: boolean }[]
  truncated: boolean
}

export const KNOWN_PROJECT_FOLDERS_MAX = 256

function collectKnownPaths(projects: Awaited<ReturnType<typeof registeredProjects>>) {
  const paths = new Set<string>()
  let truncated = false
  for (const project of projects) {
    if (!Array.isArray(project.paths)) continue
    for (const path of project.paths) {
      if (typeof path !== "string" || paths.has(path)) continue
      if (paths.size >= KNOWN_PROJECT_FOLDERS_MAX) {
        truncated = true
        return { unique: [...paths], truncated }
      }
      paths.add(path)
    }
  }
  return { unique: [...paths], truncated }
}

async function checkFolderAvailable(path: string): Promise<{ path: string; available: boolean }> {
  if (path.length > 4096 || path.includes("\0") || !isAbsolute(path)) {
    return { path, available: false }
  }
  try {
    return { path, available: (await stat(path)).isDirectory() }
  } catch {
    // A stale or temporarily disconnected folder is not a launch target.
    return { path, available: false }
  }
}

/** Inspect registered paths only; this never discovers folders, runs Git or changes registration. */
export async function knownProjectFolders(ctx: Ctx): Promise<KnownProjectFolders> {
  const { unique, truncated } = collectKnownPaths(await registeredProjects(ctx))
  const folders: KnownProjectFolders["folders"] = []
  for (let offset = 0; offset < unique.length; offset += 8) {
    folders.push(...(await Promise.all(unique.slice(offset, offset + 8).map(checkFolderAvailable))))
  }
  return { folders, truncated }
}

export const NO_REPOSITORY =
  "This folder has no Git repository. Choose a checkout or explicitly initialize an empty folder."

const isMissing = (cause: unknown): boolean => (cause as NodeJS.ErrnoException).code === "ENOENT"

export async function projectDirectory(value: unknown): Promise<string> {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    value.includes("\0") ||
    !isAbsolute(value)
  )
    throw new Error("Enter an absolute folder path.")
  const path = await realpath(value).catch((cause: unknown) => {
    throw isMissing(cause) ? new Error(`There is no folder at ${value}.`) : cause
  })
  if (!(await stat(path)).isDirectory()) throw new Error("Choose a folder, rather than a file.")
  return path
}

const inFolder = (ctx: Ctx, path: string): Ctx => ({
  ...ctx,
  env: { ...ctx.env, cwd: () => path },
})

export async function browseProjectFolder(ctx: Ctx, value: unknown): Promise<ProjectFolder> {
  const path = await projectDirectory(value ?? ctx.env.get("HOME") ?? ctx.env.cwd())
  const entries = await readdir(path, { withFileTypes: true })
  const directories = entries
    .filter((entry) => entry.isDirectory() && entry.name !== ".git")
    .sort((a, b) => a.name.localeCompare(b.name))
  const repo = await resolveRepo(inFolder(ctx, path))
  const branch = repo.ok ? await currentBranch(ctx, path) : null
  return {
    path,
    parent: dirname(path) === path ? null : dirname(path),
    directories: directories
      .slice(0, 100)
      .map((entry) => ({ name: entry.name, path: join(path, entry.name) })),
    truncated: directories.length > 100,
    checkout: repo.ok ? await realpath(repo.data.root) : null,
    ...(branch ? { branch } : {}),
    canInitialize: !repo.ok && entries.length === 0,
  }
}

export async function chooseProjectFolder(ctx: Ctx, value: unknown, initialize: boolean) {
  const path = await projectDirectory(value)
  const selected = inFolder(ctx, path)
  let repo = await resolveRepo(selected)
  if (!repo.ok) {
    if (!initialize) throw new Error(NO_REPOSITORY)
    if ((await readdir(path)).length !== 0)
      throw new Error("Git can be initialized here only when the selected folder is empty.")
    const result = await ctx.git.run(path, ["init"])
    if (result.code !== 0) throw new Error("Git could not initialize this folder.")
    repo = await resolveRepo(selected)
    if (!repo.ok) throw new Error("The new Git repository could not be read.")
  }
  const root = await realpath(repo.data.root)
  await registerProject(ctx, { ...repo.data, root })
  const project = (await listProjects(ctx)).find((item) => item.id === repo.data.id)
  if (!project) throw new Error("The selected project could not be registered. Try again.")
  return { project, path: root }
}
