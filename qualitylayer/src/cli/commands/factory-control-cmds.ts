// `qualitylayer factory defaults | default-for`: the App's factory controls, from a terminal or an
// agent, through the same functions the App's routes call.
import { parseAssignments } from "../../core/factory/overlay-defaults.ts"
import { checkoutIdOf } from "../../core/factory-runtime/paths.ts"
import { resolveRepo } from "../../core/paths.ts"
import { registerProject } from "../../core/task/store.ts"
import type { Ctx, Result } from "../../ctx.ts"
import { setDefaultFactory } from "../../server/factory-control.ts"
import {
  type DefaultsTarget,
  readStandardDefaults,
  writeStandardDefaults,
} from "../../server/standard-defaults.ts"
import { bad, badCause, flagValue, positionalArgs } from "./factory-cli-shared.ts"
import { groupsText, stageGroups } from "./factory-parameters.ts"

/** The repository at `path` (default: here), as a defaults target. */
export async function repoAt(ctx: Ctx, path?: string) {
  const scoped = path ? { ...ctx, env: { ...ctx.env, cwd: () => path } } : ctx
  const repo = await resolveRepo(scoped)
  if (!repo.ok) return repo
  const target: NonNullable<DefaultsTarget> = {
    projectId: repo.data.id,
    checkoutId: checkoutIdOf(repo.data.root),
    root: repo.data.root,
  }
  return { ok: true as const, data: target }
}

async function defaultsTarget(ctx: Ctx, args: string[]) {
  const path = flagValue(args, "--project")
  if (path === undefined) return { ok: true as const, data: null as DefaultsTarget }
  return repoAt(ctx, path)
}

type DefaultsAction = (
  ctx: Ctx,
  target: DefaultsTarget,
  scope: "project" | "personal",
  rest: string[],
) => Promise<Result<unknown>>

const DEFAULTS_ACTIONS = new Map<string, DefaultsAction>([
  [
    "get",
    async (ctx, target, scope) => defaultsReply(await readStandardDefaults(ctx, target), scope, ""),
  ],
  [
    "set",
    async (ctx, target, scope, rest) => {
      const pairs = positionalArgs(rest, ["--project"])
      if (pairs.length === 0)
        return bad("usage: qualitylayer factory defaults set <key>=<value>... [--project <path>]")
      const before = await readStandardDefaults(ctx, target)
      const saved = await writeStandardDefaults(ctx, target, {
        parameters: parseAssignments(before.spec, pairs),
        expectedRevision: before.overlayRevision,
      })
      return defaultsReply(saved, scope, `saved ${scope} Standard defaults`)
    },
  ],
  [
    "reset",
    async (ctx, target, scope) => {
      const saved = await writeStandardDefaults(ctx, target, { reset: true })
      return defaultsReply(saved, scope, `reset ${scope} Standard defaults`)
    },
  ],
])

/** `factory defaults get | set <key=value>… | reset [--project <path>]`: Standard's defaults. */
export async function handleDefaults(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [action = "get", ...rest] = args
  const target = await defaultsTarget(ctx, rest)
  if (!target.ok) return target
  const run = DEFAULTS_ACTIONS.get(action)
  if (!run) return bad(`Unknown defaults action "${action}". Use get, set or reset.`)
  try {
    return await run(ctx, target.data, target.data ? "project" : "personal", rest)
  } catch (cause) {
    return badCause(cause)
  }
}

function defaultsReply(
  state: Awaited<ReturnType<typeof readStandardDefaults>>,
  scope: string,
  headline: string,
): Result<unknown> {
  const parameters = stageGroups(state.builtin, state.spec, state.personal, state.project)
  return {
    ok: true,
    data: {
      scope,
      overrides: state.parameters,
      personal: state.personal,
      project: state.project,
      overlayRevision: state.overlayRevision,
      parameters,
    },
    terminalText: [...(headline ? [headline] : []), ...groupsText(parameters)].join("\n"),
  }
}

/** `factory default-for <global|project> <ref|default> [--project <path>]`. */
export async function handleDefaultFor(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [scope, ref] = positionalArgs(args, ["--project"])
  if ((scope !== "global" && scope !== "project") || !ref)
    return bad(
      "usage: qualitylayer factory default-for <global|project> <ref|default> [--project <path>]",
    )
  let projectId: string | undefined
  if (scope === "project") {
    const path = flagValue(args, "--project")
    const repo = await resolveRepo(path ? { ...ctx, env: { ...ctx.env, cwd: () => path } } : ctx)
    if (!repo.ok) return repo
    // As `task start` does: the checkout this runs in becomes a known project.
    await registerProject(ctx, repo.data)
    projectId = repo.data.id
  }
  const saved = await setDefaultFactory(ctx, scope, ref, projectId)
  if (!saved.ok) return saved
  if (saved.data.cleared)
    return {
      ...saved,
      terminalText: `${scope === "project" ? "This project follows the default again" : "The default is the built-in one again"}: ${saved.data.factoryId} starts new tasks`,
    }
  return {
    ...saved,
    terminalText: `${saved.data.factoryId} is now the ${scope === "global" ? "global" : "project"} default for new tasks`,
  }
}
