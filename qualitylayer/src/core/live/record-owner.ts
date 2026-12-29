import type { Ctx } from "../../ctx.ts"
import { sessionIdentity } from "../agents/detect.ts"
import { readBuildLead } from "../next/build-lead.ts"
import { keyOf, WORKFLOW_OWNER_COMMANDS } from "../task/binding.ts"
import { workflowOwnerKey } from "./record.ts"

type Call = {
  key: string
  pid: number | null
  command: string
  args: string[]
  ok: boolean
  runtimeDir: string
}

/** Helpers and visitors can report activity without taking the step from its owner. */
export async function ownsWorkflowStep(ctx: Ctx, call: Call): Promise<boolean> {
  if (ctx.visitsTask) return false
  const startsBuild = call.command === "build" && call.args[0] === "start"
  if (call.pid !== null) {
    return (
      startsBuild ||
      WORKFLOW_OWNER_COMMANDS.has(call.command) ||
      (await workflowOwnerKey(ctx, call)) === null
    )
  }
  // The sandbox may hide the CLI's parent. Without that witness a session takes a step nobody owns, and
  // one that has an owner only as the lead admitted to the build; both by the id its agent gave it.
  const native = sessionIdentity(ctx.env)
  if (!call.ok || native === null || keyOf(native.id) !== call.key) return false
  return startsBuild
    ? (await readBuildLead(ctx, call))?.session === call.key
    : (await workflowOwnerKey(ctx, call)) === null
}
