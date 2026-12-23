// `bun run dev:cli`: the source CLI runs in an isolated home with a trial only this process trusts.

import { afterAll, expect, test } from "bun:test"
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isUnlocked } from "../../scripts/unlocked.ts"

const root = mkdtempSync(join(tmpdir(), "ql-dev-cli-"))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const pkg = join(import.meta.dir, "..", "..")

async function repoAt(name: string): Promise<string> {
  const dir = join(root, name)
  const made = Bun.spawnSync(["git", "init", "-q", dir])
  expect(made.exitCode).toBe(0)
  return realpathSync(dir)
}

async function run(cmd: string[], env: Record<string, string>, cwd: string) {
  const proc = Bun.spawn(cmd, { cwd, env, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  return { code: await proc.exited, stdout, stderr }
}

test.skipIf(!isUnlocked())(
  "runs a source command in a temp home with a trial of its own",
  async () => {
    const home = join(root, "home")
    const repo = await repoAt("repo")
    const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", TMPDIR: root }
    const ran = await run(
      ["bun", "scripts/dev-cli.ts", "--home", home, "--repo", repo, "--", "artifact", "list"],
      env,
      pkg,
    )
    expect(ran.code).toBe(0)
    expect(ran.stdout).toContain("lasting_artifacts")
    expect(existsSync(join(home, ".qualitylayer", "licence.json"))).toBe(true)
    // A second run reuses the home and its key.
    const again = await run(
      ["bun", "scripts/dev-cli.ts", "--home", home, "--repo", repo, "next"],
      env,
      pkg,
    )
    expect(again.code).toBe(0)

    // The same home without the script's key holds no trial this source CLI trusts.
    const bare = await run(
      ["bun", "--conditions=licensed", join(pkg, "src", "main.ts"), "next"],
      {
        ...env,
        HOME: home,
        QUALITYLAYER_HOME: join(home, ".qualitylayer"),
        QUALITYLAYER_NO_BROWSER: "1",
        QUALITYLAYER_NO_COCKPIT: "1",
        QUALITYLAYER_API_BASE: "http://127.0.0.1:9",
        POLAR_API_BASE: "http://127.0.0.1:9",
      },
      repo,
    )
    expect(bare.code).not.toBe(0)
    expect(bare.stderr + bare.stdout).toContain("licence_")
  },
)

test("an option without its folder is refused", async () => {
  const ran = await run(
    ["bun", "scripts/dev-cli.ts", "--home"],
    { PATH: process.env.PATH ?? "" },
    pkg,
  )
  expect(ran.code).toBe(2)
  expect(ran.stderr).toContain("--home needs a folder")
})
