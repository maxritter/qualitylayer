// `qualitylayer factory` CLI: every factory control the App has, for a terminal or an agent.
import {
  BUILTIN_BLUEPRINT_NAMES,
  discoverFactoriesForCheckout,
  loadFactoryForCheckout,
  resolveTeammateReadiness,
} from "../../core/factory/index.ts"
import { runRound } from "../../core/factory-runtime/round.ts"
import { roundParts } from "../../core/factory-runtime/round-parts.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import {
  type FactoryDiscoveryEntry,
  type FactoryRef,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import {
  defaultFactoryFor,
  factoriesEverywhere,
  projectFactories,
  type ScopedFactoryEntry,
} from "../../server/factory-control.ts"
import {
  bad,
  badCause,
  flagValue,
  formatTable,
  positionalArgs,
  resolveScope,
  schemaReply,
} from "./factory-cli-shared.ts"
import { completeAttempt } from "./factory-complete.ts"
import { handleDefaultFor, handleDefaults } from "./factory-control-cmds.ts"
import { COPY_USAGE, EJECT_USAGE, handleCopy, handleInit } from "./factory-create.ts"
import { DRAFT_USAGE, handleDraft } from "./factory-draft-cmds.ts"
import { handleCheckIgnore, handleMigrate } from "./factory-maintain.ts"
import { handleRuns } from "./factory-runs.ts"
import { handleShow } from "./factory-show.ts"
import { handleTriggers, TRIGGERS_USAGE } from "./factory-trigger-cmds.ts"
import { handleValidate } from "./factory-validate.ts"
import { RETRY_USAGE, retryStageCmd } from "./stage-decide.ts"

const SUB_USAGES: Readonly<Record<string, string>> = {
  complete:
    'qualitylayer factory complete --attempt <id> [--output <file>] [--not-run "<why>"]   (end a stage: QualityLayer runs its checks and reads its reviewers\' verdicts; --output is what the stage produced, in Markdown, for its page; --not-run goes on without a required check that cannot run here)',
  list: "qualitylayer factory list [--scope all|builtin|repo] [--json]",
  show: "qualitylayer factory show [ref] [--json]",
  defaults:
    "qualitylayer factory defaults get | set <key>=<value>... | reset [--project <path>] [--json]",
  "default-for":
    "qualitylayer factory default-for <global|project> <ref|default> [--project <path>] [--json]   (default takes the choice back)",
  runs: "qualitylayer factory runs [ref] [--all-repos] [--json]",
  validate: "qualitylayer factory validate [id|path] [--json]",
  schema: "qualitylayer factory schema [name | --list]",
  init: `qualitylayer factory init <name> [--template ${BUILTIN_BLUEPRINT_NAMES.join("|")}] [--extends | --mode overlay|custom|eject] [--personal] [--force] [--json]   (--personal: yours, in ~/.qualitylayer/factories/, for every repository)`,
  inspect: "qualitylayer factory inspect <id> [--json]",
  copy: COPY_USAGE,
  retry: RETRY_USAGE,
  triggers: TRIGGERS_USAGE,
  draft: DRAFT_USAGE,
  eject: EJECT_USAGE,
  "check-ignore": "qualitylayer factory check-ignore [id] [--apply] [--json]",
  migrate: "qualitylayer factory migrate [--status | --rollback | --dry-run] [--json]",
}

export function factorySubUsage(sub: string | undefined): string | null {
  return sub !== undefined && Object.hasOwn(SUB_USAGES, sub) ? (SUB_USAGES[sub] ?? null) : null
}

function formatFactoryListTable(entries: readonly FactoryDiscoveryEntry[]): string {
  if (entries.length === 0) return "No factories found."
  const rows = entries.map((f) => [
    f.id,
    f.kind,
    String(f.stageCount),
    `${f.valid ? "valid" : `invalid (${f.errorCount} err)`}${f.preview ? " · preview" : ""}`,
    f.builtIn ? "built-in" : f.personal ? "this computer" : f.gitShareState,
    f.triggerSummary,
  ])
  return formatTable(["ID", "KIND", "STAGES", "STATUS", "GIT", "TRIGGERS"], rows)
}

/**
 * `factory list`: this checkout's factories with the built-ins and the person's own (default), only
 * the built-in blueprints (`builtin`), only this checkout's own (`repo`), or the built-ins, the
 * person's and every registered repository's (`all`).
 */
async function handleList(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const listScope = flagValue(args, "--scope")
  if (listScope !== undefined && !["all", "builtin", "repo"].includes(listScope))
    return bad(`--scope must be all, builtin or repo (got "${listScope}")`)
  const scope = await resolveScope(ctx)
  const defaultFactory = await defaultFactoryFor(ctx, scope.projectId)
  if (listScope === "all" || listScope === "builtin") {
    const everywhere = await factoriesEverywhere(ctx)
    const factories: ScopedFactoryEntry[] =
      listScope === "all"
        ? [...everywhere, ...(await projectFactories(ctx))]
        : everywhere.filter((entry) => entry.builtIn)
    return {
      ok: true,
      data: { scope: listScope, factories, defaultFactory },
      terminalText: formatFactoryListTable(factories),
    }
  }
  const discovered = await discoverFactoriesForCheckout(ctx, scope.root, scope.projectId)
  const factories =
    listScope === "repo"
      ? discovered.entries.filter((e) => !e.builtIn && !e.personal)
      : discovered.entries
  return {
    ok: true,
    data: {
      scope: listScope ?? "checkout",
      projectId: scope.projectId,
      checkoutId: discovered.checkoutId,
      factories,
      defaultFactory,
    },
    terminalText: formatFactoryListTable(factories),
  }
}

async function handleInspect(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const id = positionalArgs(args, [])[0] ?? STANDARD_FACTORY_ID
  const ref: FactoryRef = {
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
    factoryId: id,
  }
  try {
    const loaded = await loadFactoryForCheckout(ctx, scope.root, ref)
    const readiness = await resolveTeammateReadiness(
      ctx,
      scope.root,
      loaded.spec,
      loaded.rawFiles,
      {
        ref,
        definitionDigest: loaded.treeDigest,
        overlayRevision: "",
        parameters: {},
      },
    )
    return ok({
      factoryId: loaded.spec.id,
      treeDigest: loaded.treeDigest,
      spec: loaded.spec,
      readiness,
    })
  } catch (cause) {
    return badCause(cause)
  }
}

/** A scheduled round's own process; QualityLayer starts it, so no help names it. */
const ROUND = "round"
async function roundCmd(ctx: Ctx, [slug = ""]: string[]): Promise<Result<unknown>> {
  const stop = new AbortController()
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => stop.abort())
  await runRound(ctx, slug, roundParts, stop.signal)
  return ok({ task: slug, done: true })
}

type Sub = (ctx: Ctx, args: string[]) => Promise<Result<unknown>>

/** What a factory's files or folder refuse is this command's own reply. */
const refusing =
  (run: Sub): Sub =>
  (ctx, args) =>
    run(ctx, args).catch(badCause)

const SUBS = new Map<string, Sub>([
  ["list", handleList],
  ["show", handleShow],
  ["defaults", handleDefaults],
  ["default-for", handleDefaultFor],
  ["runs", handleRuns],
  ["validate", handleValidate],
  ["schema", (_ctx, args) => schemaReply(args, "x-qualitylayer")],
  ["init", handleInit],
  ["inspect", handleInspect],
  ["copy", refusing((ctx, args) => handleCopy(ctx, args, "copy"))],
  ["eject", refusing((ctx, args) => handleCopy(ctx, args, "eject"))],
  ["draft", handleDraft],
  ["triggers", handleTriggers],
  [
    "complete",
    (ctx, args) =>
      completeAttempt(ctx, {
        attemptId: flagValue(args, "--attempt"),
        ...(args.includes("--output") ? { outputFile: flagValue(args, "--output") ?? "" } : {}),
        ...(args.includes("--not-run") ? { notRun: flagValue(args, "--not-run") ?? "" } : {}),
      }),
  ],
  ["retry", retryStageCmd],
  [ROUND, roundCmd],
  ["check-ignore", refusing(handleCheckIgnore)],
  ["migrate", handleMigrate],
])

export async function factoryCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub = "", ...rest] = args
  const run = SUBS.get(sub)
  return run
    ? run(ctx, rest)
    : bad(
        `usage: qualitylayer factory ${[...SUBS.keys()].filter((name) => name !== ROUND).join(" | ")}`,
      )
}
