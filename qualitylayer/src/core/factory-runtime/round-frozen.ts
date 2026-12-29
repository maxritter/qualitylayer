// A round's commands run in a copy of the repository as it stood when the person switched its trigger on.
// A pull, a branch checked out later or an edit changes nothing in it; switched on again, it is made anew.
// The copy is a repository of its own with the checkout's remotes, in QualityLayer's folder of the project.

import { randomUUID } from "node:crypto"
import { existsSync, lstatSync } from "node:fs"
import {
  appendFile,
  chmod,
  copyFile,
  mkdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { basename, join, relative, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactoryRef } from "../../factory-contracts.ts"
import { projectRuntimeDir } from "../paths.ts"
import { copyIndex, gitPath } from "../ship/commit-index.ts"
import { personGit } from "../ship/person-git.ts"
import type { FrozenCopy } from "./local-state-shape.ts"
import { sha256Text } from "./pin-record.ts"
import { borrowIgnored, dropLeftBehind, type RunGit } from "./round-borrowed.ts"
import { removeTree } from "./round-cheap-copy.ts"
import { namingCopy } from "./round-command-path.ts"
import { ROUND_COPIES } from "./round-copies.ts"
import { entryKey } from "./scheduler-state.ts"

export type Trigger = { ref: FactoryRef; automationId: string; checkoutRoot: string }

const folderOf = (ctx: Ctx, { ref, automationId }: Trigger): string => {
  const key = sha256Text(entryKey(ref, automationId)).slice(0, 12)
  return join(projectRuntimeDir(ctx, ref.projectId), ROUND_COPIES, key)
}

const gitIn =
  (ctx: Ctx, cwd: string, always: readonly string[] = []): RunGit =>
  async (args, input) => {
    const ran = await personGit(ctx, cwd, [...always, ...args], { input })
    // `check-ignore` says with 1 that nothing is ignored.
    if (ran.code === 0 || (ran.code === 1 && args[0] === "check-ignore")) return ran.out
    throw new Error(`git ${args[0]} did not work: ${ran.said.slice(0, 300)}`)
  }

/** The copy at `root`, with git held to it: never to a repository its folder happens to lie in. */
const copyAt = (ctx: Ctx, root: string) => {
  const own = join(root, ".git")
  return { root, own, git: gitIn(ctx, root, [`--git-dir=${own}`, `--work-tree=${root}`]) }
}
type Copy = ReturnType<typeof copyAt>

/** Settings that belong to the checkout's own Git folder. */
const NOT_COPIED =
  /^(?:core\.(?:worktree|bare|hookspath|fsmonitor|repositoryformatversion|splitindex|untrackedcache|sparse\w*)|include(?:if)?\..*|(?:extensions|gc|maintenance|index)\..*)$/

const quoted = (text: string): string =>
  `"${text.replace(/["\\]/g, "\\$&").replaceAll("\n", "\\n").replaceAll("\t", "\\t")}"`

function settingLine(name: string, value: string | undefined): string {
  const [first, last] = [name.indexOf("."), name.lastIndexOf(".")]
  const part = first === last ? "" : ` ${quoted(name.slice(first + 1, last))}`
  const set = value === undefined ? "" : ` = ${quoted(value)}`
  return `[${name.slice(0, first)}${part}]\n\t${name.slice(last + 1)}${set}\n`
}

/**
 * The Git settings that hold in the checkout and not here: its own, and those the person's file names for
 * its folder. Written out, for an included file may be one a branch can change.
 */
async function writeSettings(live: RunGit, copy: Copy, common: string): Promise<void> {
  const list = ["config", "--list", "--show-origin", "-z"]
  const read = async (git: RunGit) => {
    const parts = (await git(list)).split("\0")
    return parts.flatMap((origin, at) => (at % 2 === 0 && origin ? [[origin, parts[at + 1]]] : []))
  }
  const config = join(copy.own, "config")
  const here = new Set((await read(copy.git)).map(([origin]) => origin))
  const kept = (await read(live)).flatMap(([origin = "", setting = ""]) => {
    const [name = "", ...value] = setting.split("\n")
    if (here.has(origin) || !origin.startsWith("file:") || NOT_COPIED.test(name)) return []
    return [settingLine(name, setting.includes("\n") ? value.join("\n") : undefined)]
  })
  const lfs = join(common, "lfs")
  const lines = [
    ...(existsSync(lfs) ? [settingLine("lfs.storage", lfs)] : []),
    ...kept,
    settingLine("core.hooksPath", "/dev/null"),
    settingLine("core.fsmonitor", "false"),
    settingLine("gc.auto", "0"),
    settingLine("maintenance.auto", "false"),
  ]
  // An address of the checkout's may hold a token.
  await chmod(config, 0o600)
  await appendFile(config, lines.join(""))
}

const LOOSE_MAX = 500 * 1024 * 1024

/** What nobody ignored goes along, so a forgotten data file would be copied every time. */
async function refuseHuge(live: RunGit, checkoutRoot: string, own: string): Promise<void> {
  const listed = await live(["ls-files", "--others", "--exclude-standard", "-z"])
  const files = listed.split("\0").filter((path) => !join(checkoutRoot, path).startsWith(own))
  const sizes = files.filter(Boolean).map((path) => {
    const size = lstatSync(join(checkoutRoot, path), { throwIfNoEntry: false })?.size ?? 0
    return { path, size }
  })
  if (sizes.reduce((sum, { size }) => sum + size, 0) <= LOOSE_MAX) return
  const [largest] = sizes.sort((a, b) => b.size - a.size)
  throw new Error(
    `Files Git neither tracks nor ignores take more than 500 MB here, ${largest?.path} the most. Ignore or commit them, then switch the trigger on.`,
  )
}

/** The working tree as a commit in the copy: tracked and new files, without what is ignored. */
async function snapshot(ctx: Ctx, checkoutRoot: string, copy: Copy, head: string | null) {
  const index = join(copy.own, "index")
  const add = () => copy.git([`--work-tree=${checkoutRoot}`, "add", "--all"])
  const theirs = await gitPath(ctx, checkoutRoot, "index")
  // Theirs spares git reading every file again; one split over several files cannot be taken along.
  await copyIndex(theirs, index)
    .then(add)
    .catch(async () => {
      await rm(index, { force: true })
      if (head) await copy.git(["read-tree", head])
      await add()
    })
  const tree = (await copy.git(["write-tree"])).trim()
  await rm(index)
  const commit = async (...parents: string[]) => {
    const who = ["-c", "user.name=QualityLayer", "-c", "user.email=round@localhost"]
    const made = await copy.git([...who, "commit-tree", ...parents, "-m", "As switched on", tree])
    await writeFile(join(copy.own, "HEAD"), made)
    return made.trim()
  }
  // Its files are kept in the copy itself, whatever the person's repository prunes; the history is borrowed.
  await commit()
  await copy.git(["-c", "pack.window=0", "repack", "-a", "-d", "--quiet"])
  return { tree, commit: await commit(...(head ? ["-p", head] : [])) }
}

/** The checkout's branches and tags as they are now, for a command that compares with them. */
async function takeRefs(live: RunGit, { own }: Copy, common: string): Promise<void> {
  const refs = await live([
    ...["for-each-ref", "--format=%(objectname) %(refname)"],
    ...["refs/heads", "refs/remotes", "refs/tags"],
  ])
  await rm(join(own, "refs"), { recursive: true, force: true })
  await mkdir(join(own, "refs"))
  await writeFile(join(own, "packed-refs"), refs)
  await copyFile(join(common, "shallow"), join(own, "shallow")).catch(() => {})
}

const commonOf = async (ctx: Ctx, checkoutRoot: string): Promise<string> => {
  const common = await ctx.git.commonDir(checkoutRoot)
  if (common === null) throw new Error(`${checkoutRoot} is no Git repository.`)
  return realpath(common)
}

const rootOf = (ctx: Ctx, trigger: Trigger, id: string): string =>
  // In a command it needs no quotes.
  join(folderOf(ctx, trigger), id, basename(trigger.checkoutRoot).replace(/[^\w.-]+/g, "-"))

/** `uv run` would bring the borrowed environment to the copy's lockfile first, over a network it may not have. */
export const BORROWING = { UV_NO_SYNC: "1" } as const

/** The checkout behind any link, or in words that it is gone. */
const liveRoot = (checkoutRoot: string): Promise<string> =>
  realpath(checkoutRoot).catch(() => {
    throw new Error(`The checkout at ${checkoutRoot} is gone.`)
  })

/** Where a command runs and with what; one that names the checkout by its full path means the copy. */
async function placeOf(ctx: Ctx, trigger: Trigger, live: string, copy: string): Promise<Ctx> {
  const home = ctx.env.get("HOME") ?? ""
  // `~` may be a link itself: the checkout is known by its path from there as well.
  const below = relative(await realpath(home || "/").catch(() => home), live)
  const fromHome = home === "" || below.startsWith("..") ? live : join(home, below)
  const named = { checkouts: [...new Set([trigger.checkoutRoot, live, fromHome])], home, copy }
  const own: Record<string, string> = BORROWING
  return {
    ...ctx,
    env: {
      get: (name) => own[name] ?? ctx.env.get(name),
      cwd: () => copy,
      command: (words, shell) => namingCopy(named, words, shell),
    },
  }
}

/**
 * The copy as it was made, for commands that are about to run: what earlier ones left is gone. As a round
 * starts, it takes the checkout's ignored files and branches as they are then. Throws with the reason when
 * the commands may not run.
 */
export async function frozenPlace(
  ctx: Ctx,
  trigger: Trigger,
  { id, commit }: FrozenCopy,
  starts = false,
): Promise<{ ctx: Ctx; root: string }> {
  const copy = copyAt(ctx, rootOf(ctx, trigger, id))
  const { root, own, git } = copy
  if (!existsSync(join(own, "HEAD")))
    throw new Error("The copy its commands run in is gone. Switch the trigger on again.")
  const live = await liveRoot(trigger.checkoutRoot)
  const list = join(own, "borrowed.json")
  await rm(join(own, "index.lock"), { force: true })
  await writeFile(join(own, "HEAD"), `${commit}\n`)
  await git(["reset", "--hard", "--quiet", commit])
  await dropLeftBehind(root, git, list)
  if (starts) {
    const liveGit = gitIn(ctx, live)
    await takeRefs(liveGit, copy, await commonOf(ctx, live))
    await borrowIgnored({ live, copy: root, liveGit, copyGit: git, list })
  }
  return { ctx: await placeOf(ctx, trigger, live, root), root }
}

/** Makes the copy a trigger's commands run in from now on. */
export async function freeze(ctx: Ctx, trigger: Trigger): Promise<FrozenCopy> {
  const id = randomUUID().slice(0, 8)
  const live = await liveRoot(trigger.checkoutRoot)
  const common = await commonOf(ctx, live)
  const liveGit = gitIn(ctx, live)
  const state = await realpath(ctx.home).catch(() => ctx.home)
  await refuseHuge(liveGit, live, `${state}${sep}`)
  const [format, found] = await Promise.all([
    liveGit(["rev-parse", "--show-object-format"]),
    ctx.git.run(live, ["rev-parse", "--verify", "--quiet", "HEAD"], { fresh: true }),
  ])
  const head = found.code === 0 ? found.stdout.trim() : null
  const place = join(folderOf(ctx, trigger), id)
  const made = rootOf(ctx, trigger, id)
  // One whose maker dies halfway is removed later (round-copies.ts).
  try {
    await mkdir(made, { recursive: true, mode: 0o700 })
    const copy = copyAt(ctx, await realpath(made))
    const plain = ["init", "--quiet", "--template=", `--object-format=${format.trim()}`]
    await gitIn(ctx, copy.root)([...plain, "--", copy.root])
    await mkdir(join(copy.own, "info"), { recursive: true })
    await writeFile(join(copy.own, "objects", "info", "alternates"), `${join(common, "objects")}\n`)
    // Its own ignore rules; most repositories have none beside `.gitignore`.
    await copyFile(join(common, "info", "exclude"), join(copy.own, "info", "exclude")).catch(
      () => {},
    )
    // The home folder may be the checkout: QualityLayer's own folder is no part of it.
    if (state.startsWith(`${live}${sep}`))
      await appendFile(join(copy.own, "info", "exclude"), `\n/${relative(live, state)}/\n`)
    if (existsSync(join(common, "git-crypt")))
      await symlink(join(common, "git-crypt"), join(copy.own, "git-crypt"))
    await writeSettings(liveGit, copy, common)
    const { tree, commit } = await snapshot(ctx, live, copy, head)
    const before = head && (await liveGit(["rev-parse", `${head}^{tree}`])).trim()
    const frozen = { id, commit, head, edited: tree !== before, at: ctx.clock.now() }
    await frozenPlace(ctx, trigger, frozen, true)
    return frozen
  } catch (error) {
    await removeTree(place)
    throw error
  }
}
