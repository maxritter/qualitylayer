// Git changed-file discovery and security scan subcommand for `qualitylayer quality`.

import { relative, resolve } from "node:path"
import {
  type ScanKind,
  type ScanResult,
  scanChanges,
  scanLine,
} from "../../core/code-quality/scanners/scan.ts"
import { scanSettings } from "../../core/code-quality/scanners/settings.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"

const SCAN_FLAGS: Readonly<Record<string, ScanKind>> = {
  "--secrets": "secrets",
  "--dependencies": "dependencies",
  "--workflows": "workflows",
  "--code": "code",
}

async function changedTrackedFiles(ctx: Ctx, root: string): Promise<string[]> {
  const tracked = await ctx.git.run(root, ["diff", "--name-only", "-z", "HEAD", "--"])
  if (tracked.code !== 0)
    throw new Error("Could not read changed file names; supply explicit paths")
  return tracked.stdout.split("\0").filter(Boolean)
}

export async function changedFiles(ctx: Ctx): Promise<string[]> {
  const root = await ctx.git.topLevel(ctx.env.cwd())
  if (!root) throw new Error("Run this command inside a Git repository")
  const tracked = await ctx.git.run(root, ["diff", "--name-only", "-z", "HEAD", "--"])
  const untracked = await ctx.git.run(root, ["ls-files", "--others", "--exclude-standard", "-z"])
  if (tracked.code !== 0 || untracked.code !== 0)
    throw new Error("Could not read changed file names; supply explicit paths")
  const files = [...new Set((tracked.stdout + untracked.stdout).split("\0").filter(Boolean))]
  if (files.length > 2000) throw new Error("More than 2000 paths changed; supply a focused scope")
  return files
}

/** The files changed since `rev` in commits, plus tracked working-tree changes (never untracked build caches). */
export async function changedSince(ctx: Ctx, rev: string): Promise<string[]> {
  const root = await ctx.git.topLevel(ctx.env.cwd())
  if (!root) throw new Error("Run this command inside a Git repository")
  if (!/^[\w./~^@{}-]{1,200}$/.test(rev) || rev.startsWith("-")) throw new Error("Invalid revision")
  const committed = await ctx.git.run(root, ["diff", "--name-only", "-z", `${rev}...HEAD`, "--"])
  if (committed.code !== 0) throw new Error(`Could not read the changes since ${rev}`)
  const files = [
    ...new Set([
      ...committed.stdout.split("\0").filter(Boolean),
      ...(await changedTrackedFiles(ctx, root)),
    ]),
  ]
  if (files.length > 2000) throw new Error("More than 2000 paths changed; supply a focused scope")
  return files
}

function scanText(result: ScanResult): string[] {
  const summary =
    result.state === "not_checked"
      ? `${result.name} ${result.version} · ${result.kind} · not checked`
      : scanLine({ ...result, notChecked: [] })
  return [
    summary,
    ...result.findings.map(
      ({ id, path, line, rule, message }) =>
        `  ${path}:${line} [${rule}] ${message}${id ? ` (${id})` : ""}`,
    ),
    ...(result.before ?? []).map(
      ({ path, line, rule, message }) => `  There before · ${path}:${line} [${rule}] ${message}`,
    ),
    ...result.notChecked.map(
      ({ path, reason }) => `  Not checked · ${path ? `${path} · ` : ""}${reason}`,
    ),
  ].map((line) =>
    line.replace(
      /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu,
      (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
    ),
  )
}

type ParsedScanArgs = {
  only: ScanKind[]
  paths: string[]
  since?: string
  advisories?: "online" | "local"
}

function parseScanArgs(rest: string[]): ParsedScanArgs | null {
  const only: ScanKind[] = []
  const paths: string[] = []
  let since: string | undefined
  let advisories: "online" | "local" | undefined
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] as string
    if (Object.hasOwn(SCAN_FLAGS, arg)) only.push(SCAN_FLAGS[arg] as ScanKind)
    else if (arg === "--since" && rest[i + 1] !== undefined) since = rest[++i]
    else if (arg === "--local") advisories = "local"
    else if (arg.startsWith("-")) return null
    else paths.push(arg)
  }
  if (since !== undefined && paths.length) return null
  return { only, paths, since, advisories }
}

/** `quality scan`: the security scans of changed (or named) files, as records; never a failing exit for findings. */
export async function scanCommand(
  ctx: Ctx,
  rest: string[],
  usage: string,
  runScan: typeof scanChanges = scanChanges,
): Promise<Result<unknown>> {
  const parsed = parseScanArgs(rest)
  if (parsed === null) return err({ code: "bad_args", message: usage })
  const root = await ctx.git.topLevel(ctx.env.cwd())
  if (!root) return err({ code: "bad_args", message: "Run this command inside a Git repository" })
  const cwd = ctx.env.cwd()
  const files = parsed.paths.length
    ? parsed.paths.map((path) => relative(root, resolve(cwd, path)))
    : parsed.since !== undefined
      ? await changedSince(ctx, parsed.since)
      : await changedFiles(ctx)
  const settings = await scanSettings(ctx)
  const results = await runScan(ctx, root, files, {
    ...(parsed.only.length ? { only: parsed.only } : {}),
    // Named files are asked about whole; a change only answers for what it wrote.
    ...(parsed.paths.length ? {} : { since: parsed.since ?? null }),
    advisories: parsed.advisories ?? settings.advisories,
    off: !settings.enabled,
  })
  return {
    ok: true,
    data: { root, results, lines: results.map(scanLine) },
    terminalText: results.flatMap(scanText).join("\n"),
  }
}
