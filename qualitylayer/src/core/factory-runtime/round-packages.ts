// Installed packages in a round's copy of the repository: linked as they are, unless they lead back to the
// checkout, as a workspace's node_modules and a Python environment with the project installed editable do.

import { readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs"
import { copyFile, mkdir, symlink, writeFile } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"

/** Written beside every source file, and worth nothing to a copy of it. */
export const LEFTOVER = /(?:^|\/)(?:__pycache__\/?|\.DS_Store)$/

/** Folders of installed packages whose entries may lead back to the project itself. */
const PACKAGES = /^(?:@.*|\.bin|bin|Scripts|lib|Lib|lib64|python\d[\d.]*|site-packages)$/
const PROGRAMS = /^(?:\.bin|bin|Scripts)$/
/** Where Python keeps that a project is installed from its own folder (`uv sync`, `pip install -e`). */
const EDITABLE = /\.(?:pth|egg-link)$|^__editable__.*\.py$/

type Place = {
  live: string
  copy: string
  /** Whether a path is the project's own code in the checkout, not something ignored there. */
  isCode: (path: string) => boolean
}

const targetOf = (path: string): string | null => {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

/** A text that names places in the checkout, naming the copy's; also where a link leads to the checkout. */
function renamed(text: string, { live, copy }: Place): string {
  const plain = text.replaceAll(live, copy)
  if (plain.length > 64_000) return plain
  return plain.replace(/\/[^\s'":]+/g, (path) => {
    if (targetOf(path) === live) return copy
    const folder = targetOf(dirname(path)) ?? ""
    const inLive = folder === live || folder.startsWith(`${live}${sep}`)
    return inLive ? join(copy, relative(live, folder), basename(path)) : path
  })
}

/** Whether Python would find the project itself through this file; a line of a .pth may be relative to it. */
function namesCode(path: string, at: Place): boolean {
  const text = readFileSync(path, "utf8")
  const lines = text.split("\n").map((line) => targetOf(resolve(dirname(path), line.trim())) ?? "")
  return renamed(text, at) !== text || lines.some(at.isCode)
}

function leadsBack(folder: string, at: Place): boolean {
  return readdirSync(folder, { withFileTypes: true }).some((each) => {
    const path = join(folder, each.name)
    if (each.isSymbolicLink()) return at.isCode(targetOf(path) ?? "")
    if (each.isDirectory()) return PACKAGES.test(each.name) && leadsBack(path, at)
    return each.isFile() && EDITABLE.test(each.name) && namesCode(path, at)
  })
}

const isScript = (path: string): boolean =>
  /^activate/.test(basename(path)) || readFileSync(path).subarray(0, 2).toString() === "#!"

/** The folder made anew, a link for each entry; what named the checkout's code names the copy's. */
async function remake(at: Place, path: string) {
  const [from, to] = [join(at.live, path), join(at.copy, path)]
  await mkdir(to)
  for (const each of readdirSync(from, { withFileTypes: true })) {
    const [source, target] = [join(from, each.name), join(to, each.name)]
    if (each.isSymbolicLink()) {
      const real = targetOf(source) ?? ""
      const text = readlinkSync(source)
      const within = !isAbsolute(text) && resolve(from, text).startsWith(`${from}${sep}`)
      const own = at.isCode(real) ? join(at.copy, relative(at.live, real)) : source
      await symlink(within ? text : own, target)
    } else if (each.isDirectory() && PACKAGES.test(each.name)) {
      await remake(at, join(path, each.name))
    } else if (
      each.isFile() &&
      (EDITABLE.test(each.name) || (PROGRAMS.test(basename(from)) && isScript(source)))
    ) {
      await copyFile(source, target)
      await writeFile(target, renamed(readFileSync(source, "utf8"), at))
    } else if (!LEFTOVER.test(each.name)) await symlink(source, target)
  }
}

/** Puts an ignored folder of the checkout into the copy. */
export async function linkFolder(at: Place, path: string): Promise<void> {
  const source = join(at.live, path)
  if (leadsBack(source, at)) await remake(at, path)
  else await symlink(source, join(at.copy, path), "junction")
}
