import { markViewing } from "../core/conversation/approvals.ts"
import { nativeRun } from "../core/conversation/service.ts"
import type { RunRecord } from "../core/run/contracts.ts"
import { listRuns } from "../core/run/registry.ts"
import { windowsRunCapability } from "../core/run/windows.ts"
import { availableShells, loginShell } from "./run-launch-settings.ts"
import type { Authority, RouteDeps } from "./runs-routes.ts"
import { readAppQuitFailure } from "./runs-routes-chat.ts"
import { refreshRunIntentWait, summarizeRun } from "./runs-summary.ts"
import { json } from "./runs-types.ts"

/** The running native session whose permission prompts this App client answers, if any. */
function appAnsweredSession(
  authority: Authority | null,
  canStart: boolean,
  run: RunRecord,
  summary: Awaited<ReturnType<typeof summarizeRun>>,
) {
  if (!authority?.keyPaired || !canStart || summary.settings?.answers !== "app") return null
  const session = run.status === "running" ? run.nativeSession : undefined
  return session && nativeRun(run) ? { agent: run.agent, session } : null
}

export async function handleListRuns(
  deps: RouteDeps,
  request: Request,
  authority: Authority | null,
  canStart: boolean,
): Promise<Response> {
  if (authority?.keyPaired) deps.ensureStartupRecovery()
  const task = new URL(request.url).searchParams.get("task")
  const appQuitFailure = authority?.keyPaired ? readAppQuitFailure(deps.ctx.home) : undefined
  const runs = await Promise.all(
    listRuns(deps.ctx.home)
      .filter(
        (run) =>
          task === null ||
          run.task === task ||
          (run.purpose.kind === "task" && run.purpose.task === task),
      )
      .map(async (run) => {
        const refreshed = await deps.applySettings(await refreshRunIntentWait(deps.ctx, run))
        const summary = await summarizeRun(
          deps.ctx,
          refreshed,
          canStart,
          authority?.keyPaired === true,
        )
        // When an authorized App client reads /api/agent-runs, renew the approval lease for
        // running native sessions configured with answers="app" so Terminal view and Home can
        // answer permission prompts directly in the App instead of falling back to Terminal.
        const answering = appAnsweredSession(authority, canStart, refreshed, summary)
        if (answering) await markViewing(deps.ctx, answering.agent, answering.session)
        return summary
      }),
  )
  return json({
    ...(appQuitFailure ? { appQuitFailure } : {}),
    supported:
      process.platform === "win32"
        ? windowsRunCapability().supported
        : process.platform === "darwin" || process.platform === "linux",
    platform: process.platform,
    canStart,
    canConfigure: authority?.keyPaired === true,
    // Only a session that may change New terminal's shell needs this computer's list.
    ...(authority?.keyPaired
      ? { loginShell: loginShell(deps.ctx), shells: availableShells() }
      : {}),
    runs,
  })
}
