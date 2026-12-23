// Check a release before pushing it. Docker's absence is incomplete evidence, never a pass.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { compareVersions } from "../src/core/install/download.ts"

/** An explicit per-command deadline for deliberately serial release qualification. */
export function preflightTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const value = env.QUALITYLAYER_PREFLIGHT_TIMEOUT_MS
  if (value === undefined) return 30 * 60_000
  const ms = Number(value)
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(ms) || ms > 2 * 60 * 60_000)
    throw new Error(
      "invalid QUALITYLAYER_PREFLIGHT_TIMEOUT_MS: expected a positive whole number up to 7200000",
    )
  return ms
}

function run(command: string[], cwd: string, env = process.env, input?: string) {
  const child = Bun.spawnSync(command, {
    cwd,
    env,
    stdin: input === undefined ? "ignore" : Buffer.from(input),
    stdout: "pipe",
    stderr: "pipe",
    timeout: preflightTimeoutMs(env),
  })
  if (child.exitedDueToTimeout)
    throw new Error(`${command.join(" ")} timed out after ${preflightTimeoutMs(env)}ms`)
  return { code: child.exitCode, output: child.stdout.toString() + child.stderr.toString() }
}
function requirePass(command: string[], cwd: string, env = process.env, input?: string): string {
  const result = run(command, cwd, env, input)
  if (result.code !== 0) throw new Error(`${command.join(" ")} failed:\n${result.output.trim()}`)
  if (result.output.trim()) console.log(result.output.trim())
  return result.output.trim()
}

/** Long checks write directly to the live log, including failures before an interruption. */
async function requireLivePass(command: string[], cwd: string, env = process.env): Promise<void> {
  const child = Bun.spawn(command, { cwd, env, stdout: "inherit", stderr: "inherit" })
  const timeout = preflightTimeoutMs(env)
  let expired = false
  const timer = setTimeout(() => {
    expired = true
    child.kill()
  }, timeout)
  try {
    const code = await child.exited
    if (expired) throw new Error(`${command.join(" ")} timed out after ${timeout}ms`)
    if (code !== 0) throw new Error(`${command.join(" ")} failed (exit ${code})`)
  } finally {
    clearTimeout(timer)
  }
}

async function preflight(): Promise<void> {
  preflightTimeoutMs()
  const workers = process.env.QUALITYLAYER_TEST_WORKERS
  if (
    workers !== undefined &&
    (!/^[1-9]\d*$/.test(workers) || !Number.isSafeInteger(Number(workers)))
  )
    throw new Error("invalid QUALITYLAYER_TEST_WORKERS: expected a positive whole number")
  const serial = process.env.QUALITYLAYER_PRECOMMIT_SERIAL
  if (serial !== undefined && serial !== "0" && serial !== "1")
    throw new Error("invalid QUALITYLAYER_PRECOMMIT_SERIAL: expected 0 or 1")
  const root = requirePass(["git", "rev-parse", "--show-toplevel"], process.cwd())
  const { version } = JSON.parse(readFileSync(join(root, "qualitylayer/package.json"), "utf8")) as {
    version: string
  }
  requirePass(["bash", join(root, ".github/scripts/release-notes.sh"), version], root)
  const tags = requirePass(["git", "tag", "--list", "v[0-9]*"], root).split("\n").filter(Boolean)
  const latest = tags.sort(compareVersions).at(-1)
  if (latest !== undefined && compareVersions(version, latest) <= 0)
    throw new Error(`package.json version ${version} must be newer than ${latest}`)
  console.log(`release notes and version passed: ${version}`)
  const ci = readFileSync(join(root, ".github/workflows/qualitylayer-ci.yml"), "utf8")
  const bun = ci.match(/bun-version:\s*["']?(\d+\.\d+\.\d+)/)?.[1]
  if (!bun) throw new Error("CI has no locked Bun version for the Linux suite")
  let available = false
  try {
    available = run(["docker", "info"], root).code === 0
  } catch {
    /* unavailable */
  }
  if (!available) throw new Error("incomplete: the Linux suite could not run")
  await requireLivePass(
    [
      "docker",
      "run",
      "--rm",
      "--volume",
      `${root}:/source:ro`,
      ...(workers === undefined ? [] : ["--env", `QUALITYLAYER_TEST_WORKERS=${workers}`]),
      ...(serial === undefined ? [] : ["--env", `QUALITYLAYER_PRECOMMIT_SERIAL=${serial}`]),
      `oven/bun:${bun}`,
      "sh",
      "-ec",
      "apt-get update -qq && apt-get install -y -qq git chromium shellcheck nodejs npm curl bash ca-certificates build-essential lsof procps jq >/dev/null; " +
        "mkdir -p /work /tmp/ql-home; " +
        "tar -C /source --exclude=.git --exclude=node_modules --exclude=dist --exclude=target -cf - . | tar -C /work -xf -; " +
        "export HOME=/tmp/ql-home QUALITYLAYER_HOME=/tmp/ql-home/.qualitylayer QUALITYLAYER_REQUIRE_RENDER=1 DISABLE_AUTOUPDATER=1 QUALITYLAYER_REQUIRE_MOD_TEST=1; " +
        // The App toolchain's minimal rustup installation, pinned to the native candidate's Rust.
        "curl -fsSL --retry 3 https://sh.rustup.rs -o /tmp/ql-rustup-init.sh; test -s /tmp/ql-rustup-init.sh; " +
        "sh /tmp/ql-rustup-init.sh -y --profile minimal --default-toolchain 1.99.0 --no-modify-path; " +
        'export PATH="$HOME/.cargo/bin:$PATH"; cargo --version; rustc --version; ' +
        'bash /work/.github/workflows/scripts/setup-claude-code.sh "$HOME"; ' +
        'export QUALITYLAYER_ACTIVATION_CLAUDE=$HOME/.local/share/claude/versions/2.1.357; test -x "$QUALITYLAYER_ACTIVATION_CLAUDE"; ' +
        "cd /work/docs/site; npm ci --ignore-scripts; cd /work/qualitylayer; bun install --frozen-lockfile; bun run test --all",
    ],
    root,
  )
  const scratch = mkdtempSync(join(tmpdir(), "ql-preflight-head-"))
  try {
    const gitDir = requirePass(["git", "rev-parse", "--absolute-git-dir"], root)
    const env = {
      ...process.env,
      GIT_DIR: gitDir,
      GIT_WORK_TREE: scratch,
      GIT_INDEX_FILE: join(scratch, "index"),
      QUALITYLAYER_PREFLIGHT_HEAD: "1",
      // A successful preflight means every available hook check ran, regardless of caller defaults.
      SKIP_PRECOMMIT: "0",
      SKIP_IDENTITY_CHECK: "0",
      SKIP_TRIVY: "0",
    }
    requirePass(["git", "read-tree", "HEAD"], root, env)
    requirePass(["git", "checkout-index", "-a", `--prefix=${scratch}/`], root, env)
    for (const folder of [
      "node_modules",
      "qualitylayer/node_modules",
      "docs/site/node_modules",
      "qualitylayer/dist/app/binaries",
    ])
      try {
        if (!existsSync(join(root, folder))) continue
        mkdirSync(join(scratch, folder, ".."), { recursive: true })
        symlinkSync(join(root, folder), join(scratch, folder), "dir")
      } catch {
        /* absent */
      }
    await requireLivePass(["git", "hook", "run", "--ignore-missing", "pre-commit"], scratch, env)
    const head = requirePass(["git", "rev-parse", "HEAD"], root)
    requirePass(
      ["git", "hook", "run", "--ignore-missing", "pre-push", "--", "origin"],
      scratch,
      env,
      `HEAD ${head} refs/heads/preflight ${"0".repeat(40)}\n`,
    )
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  console.log("preflight passed: release notes, version, Linux suite and HEAD hooks")
}

if (import.meta.main) {
  try {
    await preflight()
  } catch (cause) {
    console.error(cause instanceof Error ? cause.message : String(cause))
    process.exit(1)
  }
}
