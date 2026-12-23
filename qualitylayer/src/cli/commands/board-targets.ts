// Where a Board card can be built: this computer's branches, the paired machines with their folders
// of this project, and the folders on one machine.

import type { RepoRef } from "../../core/paths.ts"
import type { Ctx, Result } from "../../ctx.ts"
import type { BoardTargetMachineView } from "../../server/board-targets.ts"
import { readMachines } from "../../server/machines/store.ts"
import type { ProjectFolder } from "../../server/projects-folders.ts"
import { askBoardServer } from "./board-server.ts"

type Targets = {
  local: { agents: string[]; branches: string[]; defaultBranch: string | null }
  machines: BoardTargetMachineView[]
}

/** The id of a paired machine by its id, name or address; null for this computer. */
export async function machineId(ctx: Ctx, named: string): Promise<string | null> {
  if (named === "this" || named === "local") return null
  const machines = await readMachines(ctx)
  const found =
    machines.find((m) => m.id === named) ??
    machines.find((m) => m.name === named || m.target === named)
  if (found) return found.id
  throw Error(
    `No machine is called ${named}. ${machines.length > 0 ? `Paired: ${machines.map((m) => m.id).join(", ")}.` : "None is paired: qualitylayer machines add <user@host>."}`,
  )
}

function machineLines(m: BoardTargetMachineView): string[] {
  const state = m.error ?? (m.connected ? "connected" : m.state)
  return [
    `${m.id}  ${m.name}  ${state}`,
    ...m.matches.map(
      (match) =>
        `  ${match.root}${match.root === m.selected?.root ? "  (used)" : ""}  branches: ${match.branches.join(", ") || match.defaultBranch}`,
    ),
    ...(m.connected && !m.error && m.matches.length === 0
      ? [`  no folder of this project found: board targets --machine ${m.id} [--path <folder>]`]
      : []),
  ]
}

/** `board targets [--branch <name>]`, or `--machine <id> [--path <folder>]` for the folders on one. */
export async function readTargets(
  ctx: Ctx,
  repo: RepoRef,
  f: Record<string, string>,
): Promise<Result<unknown>> {
  const machine = f.machine ? await machineId(ctx, f.machine) : null
  if ((f.path || f.machine) && machine === null)
    throw Error("Choose a paired machine with --machine <id> to browse its folders.")
  if (machine !== null) {
    const query = new URLSearchParams({ machine, ...(f.path ? { path: f.path } : {}) })
    const data = await askBoardServer<ProjectFolder>(ctx, repo, `/target-folders?${query}`)
    return {
      ok: true,
      data,
      terminalText: [
        `${data.path}${data.checkout ? "  (in a Git repository)" : ""}`,
        ...data.directories.map((each) => `  ${each.path}`),
        ...(data.truncated ? ["  More folders here: name one with --path."] : []),
      ].join("\n"),
    }
  }
  const query = f.branch ? `?${new URLSearchParams({ branch: f.branch })}` : ""
  const data = await askBoardServer<Targets>(ctx, repo, `/targets${query}`)
  return {
    ok: true,
    data,
    terminalText: [
      `this  this computer  branches: ${data.local.branches.join(", ") || data.local.defaultBranch || "none"}`,
      ...data.machines.flatMap(machineLines),
    ].join("\n"),
  }
}

/** The folder of this project on `machine`, for every card built there; the machine checks it. */
export const chooseFolder = (ctx: Ctx, repo: RepoRef, machine: string, checkout: string) =>
  askBoardServer(ctx, repo, "/target-checkout", { machine, checkout })
