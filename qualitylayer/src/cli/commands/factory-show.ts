// `qualitylayer factory show <ref>`: stages, effective parameters by stage and the overrides in force.
import { canonicalFactoryId, loadFactoryForCheckout } from "../../core/factory/discovery.ts"
import { effectiveStandard } from "../../core/factory/overlay-defaults.ts"
import { skippedPageText } from "../../core/factory/page-files.ts"
import { pageSourcesOf, withSharedPages } from "../../core/factory/page-sources.ts"
import type { Ctx, Result } from "../../ctx.ts"
import { type FactorySpec, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { badCause, positionalArgs } from "./factory-cli-shared.ts"
import { repoAt } from "./factory-control-cmds.ts"
import { groupsText, stageGroups } from "./factory-parameters.ts"

type ShownPage = { stage: string; file: string; from: "factory" | "person" | "repository" }

/** Where the factory is read from: this checkout, or outside a repository the built-ins alone. */
async function shownFrom(ctx: Ctx) {
  const here = await repoAt(ctx)
  return here.ok
    ? { ...here.data, inRepository: true }
    : { root: ctx.home, projectId: "", checkoutId: "", inRepository: false }
}

const shownStages = ({ blueprint }: FactorySpec) =>
  blueprint.stageOrder.map((id) => {
    const stage = blueprint.stages[id]
    return {
      id,
      name: stage?.displayName ?? id,
      gates: stage?.gateOrder ?? [],
      when: stage?.when,
      guardrails: stage?.guardrails,
    }
  })

const shownPages = (spec: FactorySpec): ShownPage[] =>
  pageSourcesOf(spec).flatMap(({ stage, page }) =>
    page === null ? [] : [{ stage, file: page.file, from: page.from }],
  )

/** Whose page it is, said only when it is not the factory's own. */
const PAGE_OWNER: Record<ShownPage["from"], string> = {
  factory: "",
  person: " (yours)",
  repository: " (this repository's)",
}

const pageLine = (spec: FactorySpec, { stage, file, from }: ShownPage): string =>
  `page of ${spec.blueprint.stages[stage]?.displayName ?? stage}: ${file}${PAGE_OWNER[from]}`

export async function handleShow(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const { root, projectId, checkoutId, inRepository } = await shownFrom(ctx)
  const factoryId = canonicalFactoryId(positionalArgs(args, [])[0] ?? STANDARD_FACTORY_ID)
  try {
    const scope = { projectId, checkoutId }
    const loaded = await loadFactoryForCheckout(ctx, root, { ...scope, factoryId })
    const state =
      loaded.spec.id === STANDARD_FACTORY_ID
        ? await effectiveStandard(
            ctx,
            loaded.spec,
            projectId || undefined,
            inRepository ? root : undefined,
          )
        : null
    const { spec: effective, skipped } = await withSharedPages(
      ctx,
      root,
      scope,
      state?.spec ?? loaded.spec,
    )
    const pages = shownPages(effective)
    const overrides = { personal: state?.personal ?? {}, project: state?.project ?? {} }
    const builtin = Object.fromEntries(
      Object.entries(loaded.spec.parameters).map(([id, d]) => [id, d.default]),
    )
    const parameters = stageGroups(builtin, effective, overrides.personal, overrides.project)
    const stages = shownStages(effective)
    return {
      ok: true,
      data: {
        factoryId: loaded.spec.id,
        name: loaded.spec.name,
        kind: loaded.spec.kind,
        builtIn: loaded.spec.builtIn,
        folder: loaded.spec.relDir,
        valid: loaded.spec.valid,
        treeDigest: loaded.treeDigest,
        stages,
        dispatchMode: effective.dispatchMode,
        automations: effective.automations,
        reviews: effective.reviews,
        suites: effective.suites,
        commands: effective.commands,
        setup: effective.setup,
        timezone: effective.timezone,
        skills: effective.skills,
        parameters,
        overrides,
        ...(pages.length > 0 ? { pages } : {}),
        ...(skipped.length > 0 ? { skippedPages: skipped } : {}),
        ...(state ? { overlayRevision: state.revision } : {}),
      },
      terminalText: [
        `${loaded.spec.name} (${loaded.spec.id}, ${loaded.spec.kind})`,
        ...(loaded.spec.relDir ? [`folder: ${loaded.spec.relDir}`] : []),
        `stages: ${stages.map((s) => s.name).join(" -> ")}`,
        ...pages.map((page) => pageLine(effective, page)),
        ...skipped.map(skippedPageText),
        ...groupsText(parameters),
      ].join("\n"),
    }
  } catch (cause) {
    return badCause(cause)
  }
}
