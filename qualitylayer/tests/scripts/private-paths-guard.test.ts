// The source guard proves itself in a scratch repository: listed paths are refused in any form, a
// private folder holds ciphertext only, and every pushed commit counts, not just the last one.
// The hook runs here for real, against a repository whose middle commit carries a leak.

import { expect, test } from "bun:test"
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

const GITHUB = join(import.meta.dir, "..", "..", "..", ".github")

test("the source guard refuses listed paths, open private folders and stray ciphertext", () => {
  const run = Bun.spawnSync(
    ["python3", join(GITHUB, "scripts/check_source_policy.py"), "--self-test"],
    {
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const output = run.stdout.toString() + run.stderr.toString()
  expect(output).not.toContain("FAIL")
  expect(output).toContain("a bad blob in the middle of a range is refused")
  expect(output).toContain("a Functional Source License in between is refused")
  expect(run.exitCode).toBe(0)
})

test("the pre-push hook stops a leak in an earlier commit and knows no switch", () => {
  const root = mkdtempSync(join(tmpdir(), "ql-pre-push-"))
  try {
    const repo = join(root, "repo")
    const env = {
      PATH: process.env.PATH ?? "",
      HOME: root,
      GIT_CONFIG_NOSYSTEM: "1",
      SKIP_PREPUSH: "1",
    }
    const run = (...cmd: string[]) => Bun.spawnSync(cmd, { cwd: repo, env, stderr: "pipe" })
    const git = (...args: string[]) => {
      const done = run("git", ...args)
      if (done.exitCode !== 0) throw new Error(`git ${args[0]}: ${done.stderr}`)
      return done.stdout.toString().trim()
    }
    const put = (path: string, text: string) => {
      mkdirSync(dirname(join(repo, path)), { recursive: true })
      writeFileSync(join(repo, path), text)
    }
    const commit = (message: string) => {
      git("add", "-A")
      git("commit", "-q", "--no-verify", "-m", message)
    }
    mkdirSync(repo)
    Bun.spawnSync(["git", "init", "-q", "--bare", join(root, "remote.git")], { env })
    git("init", "-q", "-b", "main")
    git("config", "user.email", "guard@example.invalid")
    git("config", "user.name", "Guard")
    git("remote", "add", "origin", join(root, "remote.git"))
    for (const file of [
      "hooks/pre-push",
      "scripts/check_source_policy.py",
      "scripts/source_policy_git.py",
      "scripts/source_policy_lists.py",
      "private-paths.txt",
      "private-folders.txt",
    ]) {
      mkdirSync(dirname(join(repo, ".github", file)), { recursive: true })
      cpSync(join(GITHUB, file), join(repo, ".github", file))
    }
    chmodSync(join(repo, ".github/hooks/pre-push"), 0o755)
    git("config", "core.hooksPath", ".github/hooks")
    commit("base")
    git("push", "-q", "origin", "main")

    put("docs/site/api/billing.ts", "export {}\n")
    commit("leak")
    const leak = git("rev-parse", "HEAD")
    rmSync(join(repo, "docs"), { recursive: true })
    commit("hide")
    for (const ref of ["main", `${leak}:refs/tags/v1`]) {
      const push = run("git", "push", "origin", ref)
      expect(push.exitCode).not.toBe(0)
      expect(push.stderr.toString()).toContain(
        "docs/site/api/billing.ts (private-folder-plaintext)",
      )
    }
    git("reset", "-q", "--hard", "origin/main")
    put("README.md", "open\n")
    commit("clean")
    expect(run("git", "push", "origin", "main").exitCode).toBe(0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
