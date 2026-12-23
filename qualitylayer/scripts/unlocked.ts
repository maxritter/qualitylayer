// The repository is readable except for the folders in .github/private-folders.txt, which Git holds
// encrypted. This says whether this checkout has them in the clear, and runs what needs them:
//
//   unlocked.ts <command> [args…]             refuses with one sentence in a checkout without the key
//   unlocked.ts --optional <command> [args…]  leaves the command out there and says so
//
// Node APIs only: the website's scripts and test configuration use it too.

import { spawnSync } from "node:child_process"
import { closeSync, openSync, readSync } from "node:fs"
import { join } from "node:path"

const HEADER = "\0GITCRYPT\0"
const PACKAGE_ROOT = join(import.meta.dirname, "..")
/** git-crypt unlocks the whole checkout or nothing, so one file answers for all folders. */
const SAMPLE = "src/core/licence/index.ts"

export function isUnlocked(root: string = PACKAGE_ROOT): boolean {
  let file: number
  try {
    file = openSync(join(root, SAMPLE), "r")
  } catch {
    return false
  }
  try {
    const start = Buffer.alloc(HEADER.length)
    readSync(file, start, 0, HEADER.length, 0)
    return start.toString("latin1") !== HEADER
  } finally {
    closeSync(file)
  }
}

/**
 * The environment in which Bun runs the source with the real workflow engine, where this checkout
 * has it: package.json's default for `#engine` is the readable module that refuses. A variable, not
 * an argument, so the source CLI a test or a script starts gets it too.
 */
export function withEngine<Env extends Record<string, string | undefined>>(env: Env): Env {
  if (!isUnlocked()) return env
  const options = [env.BUN_OPTIONS, "--conditions=engine"].filter(Boolean).join(" ")
  return { ...env, BUN_OPTIONS: options }
}

function main(argv: string[]): number {
  const optional = argv[0] === "--optional"
  const [command, ...args] = optional ? argv.slice(1) : argv
  if (command === undefined) throw new Error("usage: unlocked.ts [--optional] <command> [args…]")
  if (!isUnlocked()) {
    const what = [command, ...args].join(" ")
    console.error(
      optional
        ? `Left out, it checks only the encrypted parts of this repository: ${what}`
        : `This needs the encrypted parts of the repository, which this copy does not have: ${what}\nCONTRIBUTING.md names what works without them.`,
    )
    return optional ? 0 : 1
  }
  const run = spawnSync(command, args, { stdio: "inherit", shell: process.platform === "win32" })
  if (run.error) throw run.error
  return run.status ?? 1
}

if (process.argv[1] && join(process.argv[1]) === import.meta.filename)
  process.exit(main(process.argv.slice(2)))
