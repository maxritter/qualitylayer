// What a round's agent sees of a repository: the tracked files of one commit, in its own folder, with a Git
// folder of their own that has the commits before it and no remote, setting or sign-in. The person's
// checkout, with its `.env`, its stashes, its other branches and the addresses in `.git/config`, stays
// closed to it.

import { lstatSync } from "node:fs"
import { copyFile, mkdir, realpath, rename, symlink, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { pinNativeRoot } from "../filesystem/anchored-root.ts"
import type { Copy, Git } from "./round-changes.ts"
import { folderAt, stampOf } from "./round-entries.ts"
import { Refusal } from "./round-forge.ts"

/**
 * git in one folder with everything off that starts another program: hooks, the file watcher,
 * housekeeping, and the filters a `.gitattributes` can name. The person's sign-in and address stay.
 */
export async function quietGit(ctx: Ctx, root: string): Promise<(cwd: string) => Git> {
  const named = await ctx.git.run(root, [
    ...["config", "--null", "--name-only", "--get-regexp", "^filter\\."],
  ])
  const settings = [
    ...["core.hooksPath=/dev/null", "core.fsmonitor=false", "submodule.recurse=false"],
    ...["gc.auto=0", "maintenance.auto=false", "core.protectHFS=true", "core.protectNTFS=true"],
    ...named.stdout
      .split("\0")
      .filter(Boolean)
      .map((key) => `${key}=${key.endsWith(".required") ? "false" : ""}`),
  ].flatMap((setting) => ["-c", setting])
  return (cwd) => async (args, options) => {
    const done = await ctx.git.run(cwd, [...settings, ...args], {
      childRepository: true,
      ...options,
    })
    if (done.code === 0) return done.stdout
    // A push says why on a line of its own. An address may carry a token, which stays here.
    const why = `${done.stdout}\n${done.stderr}`
      .split("\n")
      .find((line) => /^(?:!|fatal:|error:)/.test(line))
    const none = done.code === 124 ? "it took too long" : "no reason given"
    const words = (why ?? none).replace(/\/\/[^/@\s]*@/g, "//").slice(0, 200)
    throw new Refusal(`git ${args.find((arg) => !arg.startsWith("-"))} did not work: ${words}`)
  }
}

/** Installed packages a project's tests need: the only other thing of the checkout an agent reads. */
const DEPENDENCIES = ["node_modules", ".venv", "venv"]

const exists = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined

/**
 * Only what an installation made in the checkout itself: a branch can bring a link of one of these names
 * that leads to a folder of the person's, and then it is a link or tracked. A link inside them that
 * leads out is closed by each agent's sandbox, which goes by where a path really ends.
 */
export async function packagesIn(ctx: Ctx, root: string): Promise<string[]> {
  const names = DEPENDENCIES.map((name) => `:(top,icase)${name}`)
  const git = (await quietGit(ctx, root))(root)
  const said = await git(["ls-files", "-z", "--full-name", "--", ...names]).catch(() => null)
  // Where git does not say what is tracked, nothing is opened.
  if (said === null) return []
  const tracked = new Set(said.split("\0").map((path) => path.split("/")[0]?.toLowerCase()))
  return DEPENDENCIES.filter((name) => !tracked.has(name) && folderAt(join(root, name)) !== "").map(
    (name) => join(root, name),
  )
}

/** The history a copy brings along, unless its own change is longer. */
const HISTORY = 50

/** A commit, the name of its copy, and how many commits its own change has. */
type Wanted = { commit: string; name: string; commits?: number }

/** git on the person's repository, with a commit and an index of its own and no folder of files. */
async function ownIndex(at: (cwd: string) => Git, folder: string, common: string, commit: string) {
  const [gitDir, empty] = [join(folder, "git"), join(folder, "empty")]
  for (const each of [gitDir, empty]) await mkdir(each)
  await writeFile(join(gitDir, "commondir"), `${common}\n`)
  await writeFile(join(gitDir, "HEAD"), `${commit}\n`)
  const git: Git = (args, options) =>
    at(empty)([`--git-dir=${gitDir}`, `--work-tree=${empty}`, ...args], options)
  await git(["read-tree", commit])
  return { git, index: join(gitDir, "index") }
}

/**
 * A repository of the copy's own, with the commit and what led to it. Nothing else of the person's comes
 * along: no other branch, no stash, no setting, and no way back to where it came from.
 */
async function agentsGit(
  git: Git,
  { made, common }: { made: string; common: string },
  { commit, commits = 0 }: Wanted,
): Promise<string> {
  const format = (await git([`--git-dir=${common}`, "rev-parse", "--show-object-format"])).trim()
  // Never with another `--git-dir`: `init` would set up that one again, and that is the person's.
  await git(["init", "--quiet", "--template=", `--object-format=${format}`, "--", made])
  const own = join(made, ".git")
  await git([
    ...["fetch", "--quiet", "--no-tags", "--no-write-fetch-head"],
    ...[`--depth=${Math.max(HISTORY, commits + 1)}`, "--", common, commit],
  ])
  await mkdir(join(own, "info"), { recursive: true })
  await writeFile(join(own, "HEAD"), `${commit}\n`)
  return own
}

/** The packages installed in the checkout, where the copy's tests look for them. */
async function linkDependencies(
  packages: readonly string[],
  made: string,
  own: string,
): Promise<string[]> {
  const missing = packages.filter((path) => !exists(join(made, basename(path))))
  for (const path of missing) await symlink(path, join(made, basename(path)))
  const linked = missing.map((path) => basename(path))
  await writeFile(join(own, "info", "exclude"), linked.map((name) => `/${name}\n`).join(""))
  return linked
}

/**
 * Makes the copy of a commit in `folder`, which no agent reaches, and moves it into `agent` in one step.
 * `git` works on the person's repository with an index of its own at that commit.
 */
export async function copyOf(
  ctx: Ctx,
  { root, folder, agent }: { root: string; folder: string; agent: string },
  wanted: Wanted,
): Promise<{ git: Git; copy: Copy }> {
  const at = await quietGit(ctx, root)
  const common = await ctx.git.commonDir(root)
  if (common === null) throw new Refusal(`${root} is no Git repository.`)
  const { git, index } = await ownIndex(at, folder, await realpath(common), wanted.commit)

  const made = join(folder, wanted.name)
  await mkdir(made, { mode: 0o700 })
  const own = await agentsGit(at(made), { made, common: await realpath(common) }, wanted)
  await git([`--work-tree=${made}`, "checkout-index", "--all", "--index", "--quiet"])
  await copyFile(index, join(own, "index"))
  const linked = await linkDependencies(await packagesIn(ctx, root), made, own)

  const files = (await git(["ls-files", "-z"])).split("\0").filter(Boolean)
  const looks = files.flatMap((file): [string, string][] => {
    const now = lstatSync(join(made, file), { throwIfNoEntry: false })
    return now ? [[file, stampOf(now)]] : []
  })
  const held = await pinNativeRoot(made)
  const stands = folderAt(made)
  const path = join(agent, wanted.name)
  try {
    await rename(made, path)
  } catch (error) {
    held.close()
    throw error
  }
  const passing = join(folder, "passing")
  return { git, copy: { path, folder: stands, held, stamps: new Map(looks), linked, passing } }
}
