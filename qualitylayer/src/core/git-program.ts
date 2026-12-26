// Which git to start. On a Mac with Apple's tools, `/usr/bin/git` is a stand-in that looks the real git
// up on every call and keeps the answer in the user's temporary folder. In a sandbox that hides that
// folder each call takes seconds, so the real git is started instead, found where the stand-in finds it.

import { existsSync } from "node:fs"
import { join } from "node:path"

type Env = Record<string, string | undefined>

const STAND_IN = "/usr/bin/git"
const DEVELOPER_FOLDERS = [
  "/var/db/xcode_select_link",
  "/Applications/Xcode.app/Contents/Developer",
  "/Library/Developer/CommandLineTools",
]

/** The git behind Apple's stand-in; any other git is returned as it is. */
export function realGit(
  found: string,
  env: Env = process.env,
  platform: string = process.platform,
  exists: (path: string) => boolean = existsSync,
): string {
  if (platform !== "darwin" || found !== STAND_IN) return found
  // A chosen folder is the only one asked: without a git in it, the stand-in says so itself.
  const folders = env.DEVELOPER_DIR ? [env.DEVELOPER_DIR] : DEVELOPER_FOLDERS
  return folders.map((folder) => join(folder, "usr/bin/git")).find(exists) ?? found
}

/** What to start for `git` in this environment: asked for each call, because an Xcode update moves it. */
export function gitProgram(env: Env = process.env): string {
  if (process.platform !== "darwin") return "git"
  return Bun.which("git", { PATH: env.PATH ?? "" }) === STAND_IN ? realGit(STAND_IN, env) : "git"
}
