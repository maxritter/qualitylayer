// What a copy of the base commit borrows from the working checkout, because Git does not track it: the
// installed dependencies, and gitignored local check wrappers (e.g. `./runlocal` and `.local/`).

import { spawnSync } from "node:child_process"
import { mkdir, symlink } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Ctx } from "../ctx.ts"

/** Where the copies live, one folder each with a name this long, inside the task's runtime folder. */
export const checkoutsIn = (task: { runtimeDir: string }) => join(task.runtimeDir, "base-checkouts")
export const COPY_NAME = 8

function relativeWrapperOf(command: string): string | null {
  const first = command.trim().split(/\s+/)[0] ?? ""
  if (!first.startsWith("./")) return null
  const rel = first.slice(2)
  if (rel === "" || rel.includes("..") || rel.startsWith("/")) return null
  return rel
}

async function isGitIgnored(ctx: Ctx, repoRoot: string, rel: string): Promise<boolean> {
  const res = await ctx.git.run(repoRoot, ["check-ignore", "-q", "--", rel]).catch(() => null)
  return res?.code === 0
}

/** A Python environment that installs this checkout's own code runs the change, never the base. */
async function installsCheckout(ctx: Ctx, repoRoot: string, environment: string): Promise<boolean> {
  for (const library of ["lib/python*", "Lib"])
    for await (const path of new Bun.Glob(`${library}/site-packages/*.{pth,py}`).scan(environment))
      if ((await ctx.fs.readFile(join(environment, path))).includes(repoRoot)) return true
  return false
}

/** The ignored folders that hold installed dependencies: `node_modules`, and Python environments. */
async function installedIn(ctx: Ctx, repoRoot: string) {
  const ignored = await ctx.git.run(repoRoot, [
    "ls-files",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
  ])
  const found = { modules: [] as string[], python: [] as string[] }
  for (const entry of ignored.stdout.split("\n")) {
    const folder = entry.replace(/\/$/, "")
    const path = join(repoRoot, folder)
    if (/(^|\/)node_modules$/.test(folder)) found.modules.push(folder)
    else if (
      (entry.endsWith("/") || /venv$/.test(folder)) &&
      (await ctx.fs.exists(join(path, "pyvenv.cfg"))) &&
      !(await installsCheckout(ctx, repoRoot, path))
    )
      found.python.push(folder)
  }
  return found
}

/** Link the installed dependencies into the copy; returns what its commands need set to leave them alone. */
export async function linkInstalled(
  ctx: Ctx,
  repoRoot: string,
  dir: string,
): Promise<Record<string, string>> {
  const { modules, python } = await installedIn(ctx, repoRoot)
  const useClone =
    process.platform === "darwin" && (await ctx.fs.exists(join(repoRoot, "pnpm-lock.yaml")))
  for (const folder of [...modules, ...python]) {
    const source = join(repoRoot, folder)
    const target = join(dir, folder)
    await mkdir(dirname(target), { recursive: true })
    if (useClone && modules.includes(folder)) {
      const cloned = spawnSync("/bin/cp", ["-cR", source, target], { stdio: "ignore" })
      if (cloned.status === 0) continue
      await ctx.fs.remove(target).catch(() => {})
    }
    await symlink(source, target)
  }
  // `uv run` would install the base's lockfile into the borrowed environment.
  return python.length > 0 ? { UV_NO_SYNC: "1" } : {}
}

export async function linkIgnoredCheckWrappers(
  ctx: Ctx,
  repoRoot: string,
  dir: string,
  commands: readonly string[],
): Promise<void> {
  const candidates = new Set<string>()
  for (const command of commands) {
    const rel = relativeWrapperOf(command)
    if (rel !== null) candidates.add(rel)
  }
  let linked = false
  for (const rel of candidates) {
    const source = join(repoRoot, rel)
    const target = join(dir, rel)
    if ((await ctx.fs.exists(target)) || !(await ctx.fs.exists(source))) continue
    if (!(await isGitIgnored(ctx, repoRoot, rel))) continue
    await mkdir(dirname(target), { recursive: true })
    await symlink(source, target)
    linked = true
  }
  if (!linked) return
  const localDir = join(dir, ".local")
  const localSrc = join(repoRoot, ".local")
  if (!(await ctx.fs.exists(localDir)) && (await ctx.fs.exists(localSrc))) {
    if (await isGitIgnored(ctx, repoRoot, ".local")) await symlink(localSrc, localDir)
  }
}
