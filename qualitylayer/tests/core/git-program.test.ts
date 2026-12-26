// Apple's `/usr/bin/git` looks the real git up on every call; QualityLayer starts the real one itself.

import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { gitProgram, realGit } from "../../src/core/git-program.ts"

const XCODE = "/Applications/Xcode.app/Contents/Developer/usr/bin/git"
const TOOLS = "/Library/Developer/CommandLineTools/usr/bin/git"
const has =
  (...paths: string[]) =>
  (path: string) =>
    paths.includes(path)

test("the stand-in gives way to the git of the chosen developer folder", () => {
  const chosen = "/Applications/Xcode-beta.app/Contents/Developer"
  const real = (env: Record<string, string>, ...paths: string[]) =>
    realGit("/usr/bin/git", env, "darwin", has(...paths))
  expect(real({}, XCODE, TOOLS)).toBe(XCODE)
  expect(real({}, TOOLS)).toBe(TOOLS)
  expect(real({}, "/var/db/xcode_select_link/usr/bin/git", XCODE)).toBe(
    "/var/db/xcode_select_link/usr/bin/git",
  )
  expect(real({ DEVELOPER_DIR: chosen }, `${chosen}/usr/bin/git`, XCODE)).toBe(
    `${chosen}/usr/bin/git`,
  )
  // Without a git to start instead, the stand-in answers, as before.
  expect(real({ DEVELOPER_DIR: chosen }, XCODE)).toBe("/usr/bin/git")
  expect(real({})).toBe("/usr/bin/git")
})

test("another git, or another system's /usr/bin/git, is started as it is", () => {
  expect(realGit("/opt/homebrew/bin/git", {}, "darwin", has(XCODE))).toBe("/opt/homebrew/bin/git")
  expect(realGit("/usr/bin/git", {}, "linux", has(XCODE))).toBe("/usr/bin/git")
  expect(gitProgram({ PATH: "/nowhere" })).toBe("git")
})

test.skipIf(process.platform !== "darwin" || !(existsSync(XCODE) || existsSync(TOOLS)))(
  "on a Mac whose git is Apple's, the program started is a real git",
  () => {
    const program = gitProgram({ PATH: "/usr/bin:/bin" })
    expect(program).not.toBe("git")
    expect(existsSync(program)).toBe(true)
  },
)
