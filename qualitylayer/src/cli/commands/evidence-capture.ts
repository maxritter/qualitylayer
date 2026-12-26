// Capture-source hashing for `qualitylayer evidence`: whether a picture shows one state of the files.

import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { isAbsolute, join, relative } from "node:path"
import { promisify } from "node:util"
import { byCode } from "../../core/code-order.ts"
import { buildOwnPaths } from "../../core/gate/revision.ts"
import { revisionPaths } from "../../core/git/revision-paths.ts"
import { gitProgram } from "../../core/git-program.ts"
import type { Task } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"

const captureGit = promisify(execFile)

const GIT_ENV_KEYS = [
  "HOME",
  "USERPROFILE",
  "PATH",
  "QUALITYLAYER_HOME",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_SYSTEM",
  "GIT_CONFIG_NOSYSTEM",
  "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_COUNT",
]

function captureEnv(ctx: Ctx): Record<string, string> {
  const env = Object.fromEntries(
    [...new Set([...Object.keys(process.env), ...GIT_ENV_KEYS])].flatMap((name) => {
      const value = ctx.env.get(name)
      return value === undefined ? [] : [[name, value]]
    }),
  )
  const configCount = Number(env.GIT_CONFIG_COUNT ?? 0)
  if (!Number.isSafeInteger(configCount) || configCount < 0 || configCount > 64)
    throw new Error("Capture Git configuration exceeds its safe limit")
  for (let i = 0; i < configCount; i++) {
    for (const key of [`GIT_CONFIG_KEY_${i}`, `GIT_CONFIG_VALUE_${i}`]) {
      const value = ctx.env.get(key)
      if (value !== undefined) env[key] = value
    }
  }
  return env
}

async function runCaptureGit(
  cwd: string,
  env: Record<string, string>,
  args: string[],
): Promise<string> {
  try {
    const out = (
      await captureGit(gitProgram(env), ["--no-optional-locks", ...args], {
        cwd,
        env,
        timeout: 10_000,
        maxBuffer: 256 * 1024,
        encoding: "buffer",
        windowsHide: true,
      })
    ).stdout
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(out)
  } catch {
    throw new Error(`Capture source Git ${args[0]} failed or exceeded its output/time limit`)
  }
}

async function hashCaptureFiles(ctx: Ctx, head: string, paths: string[]): Promise<string> {
  if (!ctx.fs.readRegularFile || paths.length > 2048)
    throw new Error("Capture source inventory exceeds its safe limit")
  let budget = 32 * 1024 * 1024
  const hash = createHash("sha256").update(head)
  for (const path of paths) {
    hash.update(JSON.stringify(path))
    const info = await ctx.fs.lstat?.(path)
    if (info === null) {
      hash.update("missing")
      continue
    }
    if (info?.kind !== "file") throw new Error("Capture source must contain only regular files")
    const bytes = await ctx.fs.readRegularFile(path, Math.min(budget, 2 * 1024 * 1024))
    budget -= bytes.length
    hash.update(createHash("sha256").update(bytes).digest("hex"))
  }
  return hash.digest("hex")
}

/**
 * What the task's files are right now, committed or not: the same before and after a picture means it
 * shows one state of them. A loopback URL does not establish frontend source provenance.
 */
export async function captureSource(ctx: Ctx, task: Task): Promise<string> {
  const scope = revisionPaths(task.repoRoot, (await buildOwnPaths(ctx, task)) ?? ["."])
  const env = captureEnv(ctx)
  const textGit = (args: string[]) => runCaptureGit(task.repoRoot, env, args)
  const metadata = relative(task.repoRoot, task.dir)
  const selected = [
    ...scope.local.map((path) => `:(literal)${path}`),
    ...(!isAbsolute(metadata) && !metadata.startsWith("..")
      ? [`:(exclude,literal)${metadata.split("\\").join("/")}`]
      : []),
  ]
  const head = await textGit(["rev-parse", "--verify", "HEAD"])
  const listed = scope.local.length
    ? await textGit([
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        ...selected,
      ])
    : ""
  const paths = [
    ...new Set([
      ...listed
        .split("\0")
        .filter(Boolean)
        .map((path) => join(task.repoRoot, path)),
      ...scope.external,
    ]),
  ].sort(byCode)
  return hashCaptureFiles(ctx, head, paths)
}
