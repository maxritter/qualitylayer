// `qualitylayer factory show <ref>`: stages, effective parameters by stage and the overrides in force.
import { approvalsAt, pathsWithApprovals } from "../../core/factory/allowed-ways.ts"
import {
  canonicalFactoryId,
  discoverFactoriesForCheckout,
  loadFactoryForCheckout,
} from "../../core/factory/discovery.ts"
import { effectiveStandard } from "../../core/factory/overlay-defaults.ts"
import { skippedPageText } from "../../core/factory/page-files.ts"
import { pageSourcesOf, withSharedPages } from "../../core/factory/page-sources.ts"
import { passedWhen } from "../../core/factory-runtime/ways.ts"
import type { Ctx, Result } from "../../ctx.ts"
import {
  type FactoryDiscoveryEntry,
  type FactorySpec,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { defaultFactoryFor } from "../../server/factory-control.ts"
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

/** The stages whose approvals stop the person, on the way that stops them most, and when a choice goes past one. */
function asksOf(spec: FactorySpec): string[] {
  const ways = pathsWithApprovals(spec)
  const most = ways.reduce<string[]>(
    (found, { approvals }) => (approvals.length > found.length ? approvals : found),
    [],
  )
  const passed = passedWhen(spec)
  const named = Object.values(spec.blueprint.stages).flatMap((stage) => {
    if (!approvalsAt(spec, stage).some((gate) => most.includes(gate))) return []
    const when = passed.get(stage.id)
    const name = stage.displayName || stage.id
    return [when ? `${name} (unless: ${when.join("; ")})` : name]
  })
  return [...new Set(named)]
}

/** The first sentence of a description: when to take the factory. */
const firstSentence = (text: string): string => /^.*?[.!?](?=\s|$)/.exec(text.trim())?.[0] ?? text

/** A factory a request can start: a task's or a pull request's, worked beside the person. */
const startable = ({ kind, background, valid }: FactoryDiscoveryEntry) =>
  valid && !background && kind !== "automation"

type Brief = {
  id: string
  name: string
  group?: string
  for: string
  starts_with: string
  asks: string[]
  stages: number
  default?: true
}

const briefLine = ({ id, for: when, asks, default: own }: Brief): string =>
  `${id}${own ? " (default)" : ""}: ${when} ${asks.length > 0 ? `Asks you at ${asks.join(", ")}.` : "Asks you nothing."}`

/** `factory list --brief`: what an agent needs to pick one, a line for each. */
export async function handleBrief(ctx: Ctx): Promise<Result<unknown>> {
  const { root, projectId, checkoutId, inRepository } = await shownFrom(ctx)
  const usual = canonicalFactoryId(await defaultFactoryFor(ctx, projectId || undefined))
  const { entries } = await discoverFactoriesForCheckout(ctx, root, projectId)
  const factories = await Promise.all(
    entries.filter(startable).map(async (entry): Promise<Brief> => {
      const { spec } = await loadFactoryForCheckout(ctx, root, {
        projectId,
        checkoutId,
        factoryId: entry.id,
      })
      const asked =
        spec.id === STANDARD_FACTORY_ID
          ? (
              await effectiveStandard(
                ctx,
                spec,
                projectId || undefined,
                inRepository ? root : undefined,
              )
            ).spec
          : spec
      const first = spec.blueprint.stageOrder[0] ?? ""
      return {
        id: entry.id,
        name: entry.name,
        ...(entry.group ? { group: entry.group } : {}),
        for: firstSentence(entry.description || entry.name),
        starts_with: spec.blueprint.stages[first]?.displayName ?? first,
        asks: asksOf(asked),
        stages: entry.stageCount,
        ...(entry.id === usual ? { default: true as const } : {}),
      }
    }),
  )
  return {
    ok: true,
    data: {
      factories,
      then_do:
        'qualitylayer task start "<request>" --factory <id> --why "<one sentence: why this one>"',
    },
    terminalText: factories.map(briefLine).join("\n"),
  }
}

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
