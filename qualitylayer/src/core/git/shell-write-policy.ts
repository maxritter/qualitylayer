import { realpath } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { literalWrites, POLICY_SHELLS } from "./shell-policy-writes.ts"

const TOOLS = new Set(["Bash", "bash", "shell", "powershell", "exec_command", "local_shell"])
export const shellWriteTool = (tool: unknown): tool is string =>
  typeof tool === "string" && TOOLS.has(tool)

async function canonical(path: string): Promise<string | null> {
  const suffix: string[] = []
  for (let i = 0; i < 64; i++) {
    try {
      return join(await realpath(path), ...suffix)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return null
      const parent = dirname(path)
      if (parent === path) return null
      suffix.unshift(basename(path))
      path = parent
    }
  }
  return null
}

function isInlineShellArgv(raw: unknown): raw is string[] {
  if (!Array.isArray(raw) || !raw.every((word) => typeof word === "string")) return false
  const flag = raw[1] ?? ""
  return POLICY_SHELLS.test(basename(raw[0] ?? "")) && /^-[a-z]+$/.test(flag) && flag.includes("c")
}

function extractCommand(input: Record<string, unknown>): string | null {
  const raw = input.command ?? input.cmd
  if (typeof raw === "string") return raw
  return isInlineShellArgv(raw) ? (raw[2] ?? "") : null
}

async function protectedStatePaths(ctx: Ctx, task: Task): Promise<Map<string, string>> {
  const targets: readonly [string, string][] = [
    [join(task.runtimeDir, "gate.json"), "gate.json"],
    [join(task.runtimeDir, "events.jsonl"), "events.jsonl"],
    [join(ctx.home, "licence.json"), "licence.json"],
  ]
  const resolved = await Promise.all(
    targets.map(async ([raw, label]) => [raw, await canonical(raw), label] as const),
  )
  const map = new Map<string, string>()
  for (const [raw, canon, label] of resolved) {
    map.set(raw, label)
    if (canon) map.set(canon, label)
  }
  return map
}

/**
 * Hard safety boundary only: prevents direct shell tampering with QualityLayer's own approval and
 * licence state files (`gate.json`, `events.jsonl`, `licence.json`). Never blocks repository files,
 * `docs/plans/...` documents, or agent tool choice.
 */
export async function shellWriteDenial(
  ctx: Ctx,
  task: Task,
  tool: unknown,
  input: unknown,
): Promise<string | null> {
  if (!shellWriteTool(tool) || !input || typeof input !== "object") return null
  const given = input as Record<string, unknown>
  const command = extractCommand(given)
  if (command === null) return null
  const workdir =
    typeof given.workdir === "string"
      ? given.workdir
      : typeof given.cwd === "string"
        ? given.cwd
        : ""
  const candidates = await literalWrites(command, resolve(ctx.env.cwd(), workdir))
  if (candidates.length === 0) return null
  const [protectedMap, resolved] = await Promise.all([
    protectedStatePaths(ctx, task),
    Promise.all(candidates.map(canonical)),
  ])
  const hit = [...new Set([...candidates, ...resolved])]
    .filter((path): path is string => path !== null)
    .map((path) => protectedMap.get(path))
    .filter((label): label is string => label !== undefined)
  if (hit.length === 0) return null
  const unique = [...new Set(hit)]
  return `QualityLayer: shell commands cannot directly modify protected runtime state (${unique.join(", ")}). Use the QualityLayer CLI instead.`
}
