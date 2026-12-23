// `qualitylayer factory show | defaults | default-for | runs`: the App's factory controls, from a
// terminal or an agent, through the same functions the App's routes call.
import { canonicalFactoryId, loadFactoryForCheckout } from "../../core/factory/discovery.ts"
import { effectiveStandard, parseAssignments } from "../../core/factory/overlay-defaults.ts"
import { skippedPageText } from "../../core/factory/page-files.ts"
import { pageSourcesOf, withSharedPages } from "../../core/factory/page-sources.ts"
import { checkoutIdOf } from "../../core/factory-runtime/paths.ts"
import { resolveRepo } from "../../core/paths.ts"
import { registerProject } from "../../core/task/store.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import {
  type FactoryParameterDef,
  type FactorySpec,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { factoryRunsAcrossRepos, setDefaultFactory } from "../../server/factory-control.ts"
import {
  type DefaultsTarget,
  readStandardDefaults,
  writeStandardDefaults,
} from "../../server/standard-defaults.ts"

const bad = (message: string) => err({ code: "bad_args", message })

function flagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag)
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined
}

function positional(args: string[], valueFlags: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ""
    if (valueFlags.includes(arg)) i++
    else if (!arg.startsWith("-")) out.push(arg)
  }
  return out
}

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

type Origin = "project" | "personal" | "factory"
type Row = {
  id: string
  label: string
  type: FactoryParameterDef["type"]
  value: string | boolean | number
  default: string | boolean | number
  origin: Origin
  group?: string
  choices?: string[]
}

/** Parameters grouped by the stage panel they belong to, with their effective value and origin. */
function stageGroups(
  builtin: Readonly<Record<string, string | boolean | number>>,
  effective: FactorySpec,
  personal: Readonly<Record<string, unknown>>,
  project: Readonly<Record<string, unknown>>,
) {
  const groups = new Map<string, Row[]>()
  for (const [id, def] of Object.entries(effective.parameters)) {
    if (def.supersededBy) continue
    const stage = def.stage ?? "general"
    const origin: Origin = Object.hasOwn(project, id)
      ? "project"
      : Object.hasOwn(personal, id)
        ? "personal"
        : "factory"
    const row: Row = {
      id,
      label: def.label ?? id,
      type: def.type,
      value: def.default,
      default: builtin[id] ?? def.default,
      origin,
      ...(def.group ? { group: def.group } : {}),
      ...(def.type === "enum" ? { choices: def.choices.map((c) => c.value) } : {}),
    }
    groups.set(stage, [...(groups.get(stage) ?? []), row])
  }
  const order = effective.blueprint.stageOrder
  return [...groups.entries()]
    .sort(([a], [b]) => rank(order, a) - rank(order, b))
    .map(([stage, parameters]) => ({ stage, parameters }))
}

const rank = (order: readonly string[], stage: string) =>
  order.includes(stage) ? order.indexOf(stage) : order.length

function groupsText(groups: ReturnType<typeof stageGroups>): string[] {
  return groups.flatMap(({ stage, parameters }) => [
    `${stage}:`,
    ...parameters.map(
      (p) =>
        `  ${p.id} = ${String(p.value)}${p.origin === "factory" ? "" : `  (${p.origin} default; built-in ${String(p.default)})`}`,
    ),
  ])
}

/** `factory show <ref>`: stages, effective parameters by stage and the overrides in force. */
export async function handleShow(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const here = await repoAt(ctx)
  const root = here.ok ? here.data.root : ctx.home
  const projectId = here.ok ? here.data.projectId : ""
  const factoryId = canonicalFactoryId(positional(args, [])[0] ?? STANDARD_FACTORY_ID)
  try {
    const loaded = await loadFactoryForCheckout(ctx, root, {
      projectId,
      checkoutId: here.ok ? here.data.checkoutId : "",
      factoryId,
    })
    const standard = loaded.spec.id === STANDARD_FACTORY_ID
    const state = standard
      ? await effectiveStandard(
          ctx,
          loaded.spec,
          projectId || undefined,
          here.ok ? root : undefined,
        )
      : null
    const scope = { projectId, checkoutId: here.ok ? here.data.checkoutId : "" }
    const { spec: effective, skipped } = await withSharedPages(
      ctx,
      root,
      scope,
      state?.spec ?? loaded.spec,
    )
    const pages = pageSourcesOf(effective).flatMap(({ stage, page }) =>
      page === null ? [] : [{ stage, file: page.file, from: page.from }],
    )
    const overrides = { personal: state?.personal ?? {}, project: state?.project ?? {} }
    const builtin = Object.fromEntries(
      Object.entries(loaded.spec.parameters).map(([id, d]) => [id, d.default]),
    )
    const parameters = stageGroups(builtin, effective, overrides.personal, overrides.project)
    const stages = effective.blueprint.stageOrder.map((id) => ({
      id,
      name: effective.blueprint.stages[id]?.displayName ?? id,
      gates: effective.blueprint.stages[id]?.gateOrder ?? [],
      when: effective.blueprint.stages[id]?.when,
      guardrails: effective.blueprint.stages[id]?.guardrails,
      concurrencyMax: effective.blueprint.stages[id]?.concurrencyMax,
    }))
    return {
      ok: true,
      data: {
        factoryId: loaded.spec.id,
        name: loaded.spec.name,
        kind: loaded.spec.kind,
        builtIn: loaded.spec.builtIn,
        valid: loaded.spec.valid,
        treeDigest: loaded.treeDigest,
        stages,
        dispatchMode: effective.dispatchMode,
        automations: effective.automations,
        reviews: effective.reviews,
        suites: effective.suites,
        parameters,
        overrides,
        ...(pages.length > 0 ? { pages } : {}),
        ...(skipped.length > 0 ? { skippedPages: skipped } : {}),
        ...(state ? { overlayRevision: state.revision } : {}),
      },
      terminalText: [
        `${loaded.spec.name} (${loaded.spec.id}, ${loaded.spec.kind})`,
        `stages: ${stages.map((s) => s.name).join(" -> ")}`,
        ...pages.map(
          ({ stage, file, from }) =>
            `page of ${effective.blueprint.stages[stage]?.displayName ?? stage}: ${file}${from === "factory" ? "" : ` (${from === "person" ? "yours" : "this repository's"})`}`,
        ),
        ...skipped.map(skippedPageText),
        ...groupsText(parameters),
      ].join("\n"),
    }
  } catch (cause) {
    return bad(cause instanceof Error ? cause.message : String(cause))
  }
}

async function defaultsTarget(ctx: Ctx, args: string[]) {
  const path = flagValue(args, "--project")
  if (path === undefined) return { ok: true as const, data: null as DefaultsTarget }
  return repoAt(ctx, path)
}

/** `factory defaults get | set <key=value>… | reset [--project <path>]`: Standard's defaults. */
export async function handleDefaults(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [action, ...rest] = args
  const target = await defaultsTarget(ctx, rest)
  if (!target.ok) return target
  const scope = target.data ? "project" : "personal"
  try {
    if (action === "get" || action === undefined) {
      const state = await readStandardDefaults(ctx, target.data)
      return defaultsReply(state, scope, "")
    }
    if (action === "set") {
      const pairs = positional(rest, ["--project"])
      if (pairs.length === 0)
        return bad("usage: qualitylayer factory defaults set <key>=<value>... [--project <path>]")
      const before = await readStandardDefaults(ctx, target.data)
      const saved = await writeStandardDefaults(ctx, target.data, {
        parameters: parseAssignments(before.spec, pairs),
        expectedRevision: before.overlayRevision,
      })
      return defaultsReply(saved, scope, `saved ${scope} Standard defaults`)
    }
    if (action === "reset") {
      const saved = await writeStandardDefaults(ctx, target.data, { reset: true })
      return defaultsReply(saved, scope, `reset ${scope} Standard defaults`)
    }
    return bad(`Unknown defaults action "${action}". Use get, set or reset.`)
  } catch (cause) {
    return bad(cause instanceof Error ? cause.message : String(cause))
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
  const [scope, ref] = positional(args, ["--project"])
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

/** `factory runs [<ref>] [--all-repos]`: pinned runs here, or in every registered repository. */
export async function handleRuns(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const ref = positional(args, [])[0]
  const allRepos = args.includes("--all-repos")
  let projectId: string | undefined
  if (!allRepos) {
    const repo = await repoAt(ctx)
    if (!repo.ok) return repo
    projectId = repo.data.projectId
  }
  const data = await factoryRunsAcrossRepos(ctx, {
    ...(ref ? { factoryId: ref } : {}),
    ...(projectId ? { projectId } : {}),
  })
  return {
    ok: true,
    data,
    terminalText:
      data.runs.length === 0
        ? "No factory runs yet."
        : data.runs
            .map(
              (r) =>
                `${r.factoryId}  ${r.projectName}  ${r.title}  ${r.stage}${r.waitingOnHuman ? "  (waiting for you)" : ""}` +
                (r.automationRun
                  ? [
                      ...r.automationRun.prs.map(
                        (p) =>
                          "\n  " +
                          p.repository +
                          " #" +
                          p.number +
                          " · " +
                          p.build +
                          " · " +
                          p.approval,
                      ),
                      ...r.automationRun.escalations.map((e) => `\n  Escalation · ${e.question}`),
                    ].join("")
                  : ""),
            )
            .join("\n"),
  }
}
