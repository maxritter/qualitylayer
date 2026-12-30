// `qualitylayer factory defaults | default-for`: the App's factory controls, from a terminal or an
// agent, through the same functions the App's routes call.
import {
  harmonize,
  normalizeControls,
  parseAssignments,
  type Values,
} from "../../core/factory/overlay-defaults.ts"
import { checkoutIdOf } from "../../core/factory-runtime/paths.ts"
import { resolveRepo } from "../../core/paths.ts"
import { careOfFactory, loosened, mayLoosen, typedAs } from "../../core/run/asked-to-loosen.ts"
import type { Said } from "../../core/run/person-asked.ts"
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
import { splitAsked, withWords } from "./shared.ts"
import { defaultLoosens } from "./task-start-factory.ts"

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
  asked: string | undefined,
) => Promise<Result<unknown>>

type Patch = Record<string, string | boolean | number | null>

/**
 * Whether the person asked for what these defaults take away. A key taken back (null), and every key at
 * a reset (no patch), falls to the person's own defaults in a project and to the built-in value else.
 */
async function agreedDefaults(
  ctx: Ctx,
  target: DefaultsTarget,
  patch: Patch | null,
  given: { asked: string | undefined; command: string },
): Promise<Result<Said | null>> {
  const now = await readStandardDefaults(ctx, target)
  const own = { ...(patch === null ? {} : now.parameters), ...normalizeControls(patch ?? {}) }
  const kept = Object.entries(own).filter(([, value]) => value !== null)
  const back = Object.keys(now.builtin).filter((key) => patch === null || own[key] === null)
  const under = target
    ? careOfFactory((await readStandardDefaults(ctx, null)).spec)
    : {
        ...careOfFactory(now.spec),
        ...Object.fromEntries(back.map((key) => [key, now.builtin[key]])),
      }
  const after = { ...under, ...harmonize(Object.fromEntries(kept) as Values) }
  const less = loosened(careOfFactory(now.spec), after)
  return mayLoosen(ctx, less, given)
}

const DEFAULTS_ACTIONS = new Map<string, DefaultsAction>([
  [
    "get",
    async (ctx, target, scope) => defaultsReply(await readStandardDefaults(ctx, target), scope, ""),
  ],
  [
    "set",
    async (ctx, target, scope, rest, asked) => {
      const pairs = positionalArgs(rest, ["--project"])
      if (pairs.length === 0)
        return bad("usage: qualitylayer factory defaults set <key>=<value>... [--project <path>]")
      const before = await readStandardDefaults(ctx, target)
      const parameters = parseAssignments(before.spec, pairs)
      const command = typedAs(["factory", "defaults", "set", ...rest])
      const agreed = await agreedDefaults(ctx, target, parameters, { asked, command })
      if (!agreed.ok) return agreed
      const saved = await writeStandardDefaults(ctx, target, {
        parameters,
        expectedRevision: before.overlayRevision,
      })
      return withWords(defaultsReply(saved, scope, `saved ${scope} Standard defaults`), agreed.data)
    },
  ],
  [
    "reset",
    async (ctx, target, scope, rest, asked) => {
      const command = typedAs(["factory", "defaults", "reset", ...rest])
      const agreed = await agreedDefaults(ctx, target, null, { asked, command })
      if (!agreed.ok) return agreed
      const saved = await writeStandardDefaults(ctx, target, { reset: true })
      return withWords(defaultsReply(saved, scope, `reset ${scope} Standard defaults`), agreed.data)
    },
  ],
])

/** `factory defaults get | set <key=value>… | reset [--project <path>]`: Standard's defaults. */
export async function handleDefaults(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const { asked, rest: words } = splitAsked(args)
  const [action = "get", ...rest] = words
  const target = await defaultsTarget(ctx, rest)
  if (!target.ok) return target
  const run = DEFAULTS_ACTIONS.get(action)
  if (!run) return bad(`Unknown defaults action "${action}". Use get, set or reset.`)
  try {
    return await run(ctx, target.data, target.data ? "project" : "personal", rest, asked)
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

/** `factory default-for <global|project> <ref|default> [--project <path>] [--asked "<their words>"]`. */
export async function handleDefaultFor(ctx: Ctx, words: string[]): Promise<Result<unknown>> {
  const { asked, rest: args } = splitAsked(words)
  const [scope, ref] = positionalArgs(args, ["--project"])
  if ((scope !== "global" && scope !== "project") || !ref)
    return bad(
      "usage: qualitylayer factory default-for <global|project> <ref|default> [--project <path>]",
    )
  const path = flagValue(args, "--project")
  const place = path ? { ...ctx, env: { ...ctx.env, cwd: () => path } } : ctx
  const command = typedAs(["factory", "default-for", ...args])
  const agreed = await mayLoosen(ctx, await defaultLoosens(place, ref), { asked, command })
  return agreed.ok ? saveDefault(ctx, place, scope, ref) : agreed
}

async function saveDefault(
  ctx: Ctx,
  place: Ctx,
  scope: "global" | "project",
  ref: string,
): Promise<Result<unknown>> {
  const repo = scope === "project" ? await resolveRepo(place) : null
  if (repo?.ok === false) return repo
  // As `task start` does: the checkout this runs in becomes a known project.
  if (repo !== null) await registerProject(ctx, repo.data)
  const saved = await setDefaultFactory(ctx, scope, ref, repo?.data.id)
  if (!saved.ok) return saved
  const { cleared, factoryId } = saved.data
  const back =
    scope === "project"
      ? "This project follows the default again"
      : "The default is the built-in one again"
  return {
    ...saved,
    terminalText: cleared
      ? `${back}: ${factoryId} starts new tasks`
      : `${factoryId} is now the ${scope} default for new tasks`,
  }
}
