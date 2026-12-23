// The bytes of a few files kept while hooks run over them, so they can be put back exactly.

import { cp, lstat, mkdir, readFile, rm } from "node:fs/promises"
import { dirname, join } from "node:path"

export class SavedFiles {
  private constructor(
    private readonly root: string,
    private readonly folder: string,
    private readonly paths: string[],
  ) {}

  static async of(root: string, paths: string[], folder: string): Promise<SavedFiles> {
    const kept = new SavedFiles(root, folder, paths)
    for (const path of paths) await copy(join(root, path), join(folder, path))
    return kept
  }

  /**
   * Put back every file that is not as it was saved; an untouched one is not written. What stood there
   * may be the person's own save during the commit, so it is kept in `replaced` first: these are the
   * files it holds.
   */
  async restore(replaced: string): Promise<string[]> {
    const kept: string[] = []
    for (const path of this.paths) {
      const saved = join(this.folder, path)
      const live = join(this.root, path)
      if (await same(saved, live)) continue
      if (await copy(live, join(replaced, path))) kept.push(path)
      await rm(live, { force: true })
      await copy(saved, live)
    }
    return kept
  }
}

/** Copy a file or a link itself, with its mode and times; a missing one leaves nothing, and says so. */
async function copy(from: string, to: string): Promise<boolean> {
  if ((await lstat(from).catch(() => null)) === null) return false
  await mkdir(dirname(to), { recursive: true })
  await cp(from, to, { verbatimSymlinks: true, preserveTimestamps: true })
  return true
}

async function same(a: string, b: string): Promise<boolean> {
  const [one, two] = await Promise.all([a, b].map((path) => lstat(path).catch(() => null)))
  if (!one || !two) return !one && !two
  if (one.mode !== two.mode || one.size !== two.size) return false
  if (!one.isFile()) return one.mtimeMs === two.mtimeMs
  const [first, second] = await Promise.all([readFile(a), readFile(b)])
  return first.equals(second)
}
