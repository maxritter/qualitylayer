// Private snapshot staging, Git index preparation, and lint stability verification.

import { randomUUID } from "node:crypto"
import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { realGit } from "../git-program.ts"
import type { Deadline } from "./deadline.ts"
import { runQualityProcess } from "./engine.ts"
import type { CapturedSource } from "./project-capture.ts"
import { type AnalysisConfig, analysisConfig, digest, readJson } from "./project-config.ts"

export function toolEnvironment(ctx: Ctx): Record<string, string> {
  const home = ctx.env.get("HOME") ?? ctx.env.get("USERPROFILE") ?? dirname(ctx.home)
  const env: Record<string, string> = {
    HOME: home,
    USERPROFILE: ctx.env.get("USERPROFILE") ?? home,
    QUALITYLAYER_HOME: ctx.home,
    XDG_CONFIG_HOME: ctx.env.get("XDG_CONFIG_HOME") ?? join(home, ".config"),
    XDG_CACHE_HOME: ctx.env.get("XDG_CACHE_HOME") ?? join(home, ".cache"),
    APPDATA: ctx.env.get("APPDATA") ?? join(home, "AppData", "Roaming"),
    LOCALAPPDATA: ctx.env.get("LOCALAPPDATA") ?? join(home, "AppData", "Local"),
  }
  for (const name of ["PATH", "SystemRoot", "TMPDIR", "TMP", "TEMP"]) {
    const value = ctx.env.get(name)
    if (value !== undefined) env[name] = value
  }
  return env
}

export async function prepareGit(
  ctx: Ctx,
  snapshot: string,
  files: number,
  deadline?: Deadline,
): Promise<void> {
  const git = Bun.which("git", { PATH: ctx.env.get("PATH") ?? "", cwd: dirname(ctx.home) })
  if (!git) throw new Error("Git is unavailable for the private code-quality capture")
  const emptyConfig = process.platform === "win32" ? "NUL" : "/dev/null"
  const env = {
    ...toolEnvironment(ctx),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_SYSTEM: emptyConfig,
    GIT_TERMINAL_PROMPT: "0",
  }
  // A whole repository (the ratchet) takes git longer to add than a turn's files.
  const limit = 1500 + files * 5
  const call = async (args: string[]) => {
    const result = await runQualityProcess([realGit(git), ...args], {
      cwd: snapshot,
      timeoutMs: deadline?.within(limit) ?? limit,
      maxStdoutBytes: 64 * 1024,
      maxStderrBytes: 16 * 1024,
      env,
    })
    if (result.exitCode !== 0 || result.timedOut || result.outputExceeded || result.error)
      throw new Error("Could not prepare the bounded private code-quality Git index")
  }
  await call(["-c", "init.templateDir=", "init", "--quiet"])
  await call([
    `--git-dir=${join(snapshot, ".git")}`,
    `--work-tree=${snapshot}`,
    "--literal-pathspecs",
    "add",
    "--",
    ".",
  ])
}

export async function pruneOldSnapshots(
  ctx: Ctx,
  folder: string,
  projectId: string,
): Promise<void> {
  for (const name of await ctx.fs.readdir(folder)) {
    if (!/^inputs-[a-f0-9-]{36}$/.test(name)) continue
    const old = join(folder, name)
    if ((await ctx.fs.lstat?.(old))?.kind !== "directory") continue
    const owner = await readJson<{ schema: number; project: string }>(
      ctx,
      join(old, ".qlty", "qualitylayer-input.json"),
    )
    if (owner?.schema === 1 && owner.project === projectId) await ctx.fs.remove(old)
  }
}

export async function createAnalysisSnapshot(
  ctx: Ctx,
  project: { id: string; folder: string },
  sources: Map<string, CapturedSource>,
  config: AnalysisConfig,
  deadline?: Deadline,
): Promise<string> {
  const snapshot = join(project.folder, `inputs-${randomUUID()}`)
  await ctx.fs.mkdir(snapshot, { mode: 0o700 })
  try {
    await ctx.fs.mkdir(join(snapshot, ".qlty"), { mode: 0o700 })
    await ctx.fs.writeFile(
      join(snapshot, ".qlty", "qualitylayer-input.json"),
      JSON.stringify({ schema: 1, project: project.id }),
      { mode: 0o600 },
    )
    for (const [path, source] of sources) {
      await ctx.fs.mkdir(dirname(join(snapshot, path)), { mode: 0o700 })
      await ctx.fs.writeFile(join(snapshot, path), source.text, { mode: 0o400 })
    }
    await ctx.fs.mkdir(join(snapshot, ".qlty"), { mode: 0o700 })
    await ctx.fs.writeFile(join(snapshot, ".qlty", "qlty.toml"), config.text, { mode: 0o600 })
    await prepareGit(ctx, snapshot, sources.size, deadline)
    return snapshot
  } catch (error) {
    await ctx.fs.remove(snapshot)
    throw error
  }
}

export async function verifyLintStability(
  ctx: Ctx,
  root: string,
  sources: Map<string, CapturedSource>,
  configurationHash: string,
): Promise<void> {
  for (const [path, source] of sources) {
    if (digest(await ctx.fs.readFile(join(root, path))) !== source.sha256)
      throw new Error(`Source changed during lint analysis: ${path}; result is incomplete`)
  }
  if ((await analysisConfig(ctx, root)).lintPolicyHash !== configurationHash)
    throw new Error("Qlty policy changed during lint analysis; result is incomplete")
}
