import { installedPlanners } from "../core/board/planners.ts"
import {
  listOriginBranches,
  localBranchSyncStatus,
  readRemoteCheckouts,
  resolveTargetBranch,
  saveRemoteCheckout,
} from "../core/board/repo-match.ts"
import { boardFile } from "../core/board/store.ts"
import type { RepoRef } from "../core/paths.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import { DEFAULT_PREFLIGHT_TIMEOUT_MS, queryRemotePreflight } from "./board-mirror.ts"
import type { RemoteCheckoutMatch } from "./board-remote.ts"
import { json } from "./http-result.ts"
import type { Machines, MachineView } from "./machines/manager.ts"
import { readArtifactBody } from "./request-body.ts"
import type { Hub } from "./watch.ts"

export type BoardTargetMachineView = {
  id: string
  name: string
  state: MachineView["state"]
  connected: boolean
  agents: string[]
  defaultAgent?: string
  matches: RemoteCheckoutMatch[]
  selected: RemoteCheckoutMatch | null
  savedCheckout?: string
  unsupportedVersion?: boolean
  error?: string
  localSync?: {
    targetBranch: string
    currentBranch: string | null
    onTargetBranch: boolean
    aheadOfOrigin: number
    originExists: boolean
  }
}

type TargetLookup = {
  ctx: Ctx
  repo: RepoRef
  machines: Machines | undefined
  branch?: string
  localDefaultBranch: string | null
  savedCheckouts: Record<string, string>
}

function unreachableTarget(
  m: MachineView,
  state: MachineView["state"],
  savedCheckout: string | undefined,
): BoardTargetMachineView {
  return {
    id: m.id,
    name: m.name,
    state,
    connected: false,
    agents: [],
    matches: [],
    selected: null,
    ...(savedCheckout ? { savedCheckout } : {}),
  }
}

function refusedTarget(
  m: MachineView,
  error: string,
  unsupportedVersion?: boolean,
): BoardTargetMachineView {
  return {
    id: m.id,
    name: m.name,
    state: m.state,
    connected: true,
    agents: [],
    matches: [],
    selected: null,
    ...(unsupportedVersion ? { unsupportedVersion } : {}),
    error,
  }
}

async function describeTarget(
  { ctx, repo, machines, branch, localDefaultBranch, savedCheckouts }: TargetLookup,
  m: MachineView,
): Promise<BoardTargetMachineView> {
  const savedCheckout = savedCheckouts[m.id]
  if (m.state !== "connected" || !machines) return unreachableTarget(m, m.state, savedCheckout)
  const pre = await queryRemotePreflight(ctx, machines, m.id, repo, {
    branch,
    explicitCheckout: savedCheckout,
  })
  if (pre.kind === "offline") return unreachableTarget(m, "offline", savedCheckout)
  if (pre.kind === "unsupported")
    return refusedTarget(
      m,
      "Update QualityLayer on this machine to build Board tickets remotely.",
      true,
    )
  if (pre.kind === "error") return refusedTarget(m, pre.message)
  const targetBranch = branch ?? pre.data.selected?.defaultBranch ?? localDefaultBranch ?? "main"
  const localSync = await localBranchSyncStatus(ctx, repo.root, targetBranch)
  return {
    id: m.id,
    name: m.name,
    state: m.state,
    connected: true,
    agents: pre.data.agents,
    defaultAgent: pre.data.defaultAgent,
    matches: pre.data.matches,
    selected: pre.data.selected,
    ...(savedCheckout ? { savedCheckout } : {}),
    localSync,
  }
}

export async function boardTargetsRoute(
  ctx: Ctx,
  repo: RepoRef,
  machines: Machines | undefined,
  url: URL,
): Promise<Response> {
  const branch = url.searchParams.get("branch") ?? undefined
  const [localAgents, localBranches, localDefaultBranch, savedCheckouts] = await Promise.all([
    installedPlanners(ctx),
    listOriginBranches(ctx, repo.root),
    resolveTargetBranch(ctx, repo.root, branch),
    readRemoteCheckouts(ctx, repo.id),
  ])
  const lookup = { ctx, repo, machines, branch, localDefaultBranch, savedCheckouts }
  const remoteTargets = await Promise.all(
    (machines?.list() ?? []).map((m) => describeTarget(lookup, m)),
  )
  return json(
    ok({
      local: {
        id: "local",
        name: "This Mac",
        agents: localAgents,
        branches: localBranches,
        defaultBranch: localDefaultBranch,
      },
      machines: remoteTargets,
    }),
  )
}

const badArgs = (message: string) => json(err({ code: "bad_args", message }))

async function readCheckoutChoice(request: Request) {
  const bytes = await readArtifactBody(request, 16 * 1024)
  const raw = JSON.parse(new TextDecoder().decode(bytes)) as {
    machine?: unknown
    checkout?: unknown
  }
  return {
    machineId: typeof raw.machine === "string" ? raw.machine.trim() : "",
    checkout: typeof raw.checkout === "string" ? raw.checkout.trim() : "",
  }
}

async function saveCheckoutChoice(
  { ctx, repo, machines }: Pick<TargetLookup, "ctx" | "repo" | "machines">,
  hub: Hub,
  { machineId, checkout }: { machineId: string; checkout: string },
) {
  if (!machineId || !checkout) return badArgs("Choose a machine and folder path.")
  if (!machines?.list().some((m) => m.id === machineId && m.state === "connected"))
    return badArgs("Connect the target machine before choosing its folder.")
  const pre = await queryRemotePreflight(ctx, machines, machineId, repo, {
    explicitCheckout: checkout,
  })
  if (pre.kind !== "ok" || !pre.data.selected)
    return badArgs(
      pre.kind === "error"
        ? pre.message
        : "That folder is not a Git repository on the target machine.",
    )
  // Asked for a folder it does not have, the machine answers with the one it found: never save that.
  const { root } = pre.data.selected
  if (checkout !== root && !checkout.startsWith(`${root}/`))
    return badArgs(`That folder is not this project there. The machine has it at ${root}.`)
  await saveRemoteCheckout(ctx, repo.id, machineId, root)
  hub.publish({ type: "task-changed", path: boardFile(ctx, repo) })
  return json(
    ok({ machine: machineId, checkout: pre.data.selected.root, match: pre.data.selected }),
  )
}

export async function boardTargetCheckoutRoute(
  ctx: Ctx,
  repo: RepoRef,
  machines: Machines | undefined,
  request: Request,
  hub: Hub,
): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 })
  try {
    return await saveCheckoutChoice({ ctx, repo, machines }, hub, await readCheckoutChoice(request))
  } catch (cause) {
    return badArgs(cause instanceof Error ? cause.message : "Could not save target checkout.")
  }
}

export async function boardTargetFoldersRoute(
  machines: Machines | undefined,
  url: URL,
): Promise<Response> {
  const machineId = url.searchParams.get("machine")?.trim() ?? ""
  const folderPath = url.searchParams.get("path") ?? undefined
  if (!machineId || !machines) {
    return json(err({ code: "bad_args", message: "Choose a connected target machine." }))
  }
  const query = folderPath ? `?path=${encodeURIComponent(folderPath)}` : ""
  try {
    const res = await machines.request(machineId, `/api/projects/folders${query}`, {
      timeoutMs: DEFAULT_PREFLIGHT_TIMEOUT_MS,
    })
    if (res === null) {
      return json(err({ code: "bad_args", message: "Target machine is offline." }))
    }
    return new Response(res.body, {
      status: res.status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    })
  } catch (cause) {
    return json(
      err({
        code: "bad_args",
        message:
          cause instanceof Error ? cause.message : "Could not browse folders on target machine.",
      }),
    )
  }
}
