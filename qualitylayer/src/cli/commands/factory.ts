// `qualitylayer factory` CLI: every factory control the App has, for a terminal or an agent.
import { readFile } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { byCode } from "../../core/code-order.ts"
import { settleConfig } from "../../core/config-settle.ts"
import { DEFAULT_CONFIG } from "../../core/config-values.ts"
import { canonicalFactoryId } from "../../core/factory/discovery.ts"
import { copyFactory } from "../../core/factory/eject.ts"
import {
  applyGitignoreVisibilityPatch,
  BUILTIN_BLUEPRINT_NAMES,
  type BuiltinBlueprintName,
  computeGitVisibility,
  discoverFactoriesForCheckout,
  getSchemaText,
  listSchemaNames,
  loadFactoryForCheckout,
  migrateConfigPure,
  migrateLegacyConfig,
  parseYamlCst,
  putFile,
  readMigrationStatus,
  readRepoFolder,
  readTreeFilesSafe,
  resolveTeammateReadiness,
  rollbackLegacyConfig,
  scaffoldFactoryDraft,
  sha256Text,
  validateFactoryFiles,
  verifyMigrationEquivalence,
} from "../../core/factory/index.ts"
import { repositoryPagesOf, sharedPageProblems } from "../../core/factory/page-sources.ts"
import { checkoutIdOf } from "../../core/factory-runtime/paths.ts"
import { resolveRepo } from "../../core/paths.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import {
  COMPONENTS_REPO_DIR,
  FACTORIES_REPO_DIR,
  type FactoryDiscoveryEntry,
  type FactoryDraftPayload,
  type FactoryRef,
  type FactorySpec,
  PAGES_REPO_DIR,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import {
  builtinFactories,
  defaultFactoryFor,
  projectFactories,
  type ScopedFactoryEntry,
} from "../../server/factory-control.ts"
import { completeAttempt } from "./factory-complete.ts"
import { handleDefaultFor, handleDefaults, handleRuns, handleShow } from "./factory-control-cmds.ts"
import { DRAFT_USAGE, handleDraft } from "./factory-draft-cmds.ts"
import { handleTriggers, TRIGGERS_USAGE } from "./factory-trigger-cmds.ts"
import { strictArgs } from "./shared.ts"
import { RETRY_USAGE, retryStageCmd } from "./stage-decide.ts"

const bad = (message: string) => err({ code: "bad_args", message })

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
  init: `qualitylayer factory init <name> [--template ${BUILTIN_BLUEPRINT_NAMES.join("|")}] [--extends | --mode overlay|custom|eject] [--force] [--json]`,
  inspect: "qualitylayer factory inspect <id> [--json]",
  copy: "qualitylayer factory copy [ref] [--as <name>] [--overwrite] [--json]",
  retry: RETRY_USAGE,
  triggers: TRIGGERS_USAGE,
  draft: DRAFT_USAGE,
  eject: "qualitylayer factory eject <id> [--as <name>] [--overwrite]",
  "check-ignore": "qualitylayer factory check-ignore [id] [--apply] [--json]",
  migrate: "qualitylayer factory migrate [--status | --rollback | --dry-run] [--json]",
}

export function factorySubUsage(sub: string | undefined): string | null {
  return sub !== undefined && Object.hasOwn(SUB_USAGES, sub) ? (SUB_USAGES[sub] ?? null) : null
}

function flagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag)
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined
}

function positionalArgs(args: string[], valueFlags: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === undefined) continue
    if (valueFlags.includes(arg)) {
      i++
      continue
    }
    if (arg.startsWith("-")) continue
    out.push(arg)
  }
  return out
}

async function resolveScope(
  ctx: Ctx,
): Promise<{ root: string; projectId: string; checkoutId: string }> {
  const repo = await resolveRepo(ctx)
  const root = repo.ok ? repo.data.root : ctx.env.cwd()
  const projectId = repo.ok ? repo.data.id : `dir-${sha256Text(resolve(root)).slice(0, 12)}`
  return { root, projectId, checkoutId: checkoutIdOf(root) }
}

async function writeDraftFiles(
  ctx: Ctx,
  checkoutRoot: string,
  draft: FactoryDraftPayload,
): Promise<string[]> {
  const written: string[] = []
  for (const file of draft.files) {
    const rel = `${FACTORIES_REPO_DIR}/${draft.ref.factoryId}/${file.relPath}`
    await putFile(ctx, checkoutRoot, rel, file.content)
    written.push(rel)
  }
  return written
}

function formatTable(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)))
  const formatRow = (cols: readonly string[]) =>
    cols
      .map((cell, i) => (i === cols.length - 1 ? cell : cell.padEnd(widths[i] ?? 0)))
      .join("  ")
      .trimEnd()
  return [formatRow(headers), ...rows.map(formatRow)].join("\n")
}

function formatFactoryListTable(entries: readonly FactoryDiscoveryEntry[]): string {
  if (entries.length === 0) return "No factories found."
  const rows = entries.map((f) => [
    f.id,
    f.kind,
    String(f.stageCount),
    `${f.valid ? "valid" : `invalid (${f.errorCount} err)`}${f.preview ? " · preview" : ""}`,
    f.builtIn ? "built-in" : f.gitShareState,
    f.triggerSummary,
  ])
  return formatTable(["ID", "KIND", "STAGES", "STATUS", "GIT", "TRIGGERS"], rows)
}

function isShippedStandardBlueprintPath(
  candidatePath: string,
  rawFiles: Record<string, { content: string }>,
): boolean {
  const normalized = candidatePath.replace(/\\/g, "/")
  if (normalized.includes(`/${FACTORIES_REPO_DIR}/`)) return false
  if (!/(?:^|\/)factory\/blueprints\/standard$/.test(normalized)) return false
  const manifestFile = rawFiles["component.yaml"]
  if (!manifestFile) return false
  const parsed = parseYamlCst(manifestFile.content, "component.yaml", [])
  if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return false
  }
  const manifest = parsed.value as Record<string, unknown>
  return manifest.kind === "blueprint" && manifest.name === "standard"
}

/**
 * `factory list`: this checkout's factories with the built-ins (default), only the built-in
 * blueprints (`builtin`), only this checkout's own (`repo`), or the built-ins plus every registered
 * repository's (`all`).
 */
async function handleList(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const listScope = flagValue(args, "--scope")
  if (listScope !== undefined && !["all", "builtin", "repo"].includes(listScope))
    return bad(`--scope must be all, builtin or repo (got "${listScope}")`)
  const scope = await resolveScope(ctx)
  const defaultFactory = await defaultFactoryFor(ctx, scope.projectId)
  if (listScope === "all" || listScope === "builtin") {
    const factories: ScopedFactoryEntry[] = await builtinFactories(ctx)
    if (listScope === "all") factories.push(...(await projectFactories(ctx)))
    return {
      ok: true,
      data: { scope: listScope, factories, defaultFactory },
      terminalText: formatFactoryListTable(factories),
    }
  }
  const discovered = await discoverFactoriesForCheckout(ctx, scope.root, scope.projectId)
  const factories =
    listScope === "repo" ? discovered.entries.filter((e) => !e.builtIn) : discovered.entries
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

async function handleSchema(args: string[]): Promise<Result<unknown>> {
  if (args.includes("--list")) {
    return ok({ schemas: listSchemaNames() })
  }
  const name = positionalArgs(args, [])[0] ?? "x-qualitylayer"
  const found = getSchemaText(name)
  if (!found) {
    return bad(`Unknown schema "${name}". Available: ${listSchemaNames().join(", ")}`)
  }
  return {
    ok: true,
    data: { name, path: found.path, schema: JSON.parse(found.text) as unknown },
    terminalText: found.text,
  }
}

function toFactoryValidateResult(input: {
  label: string
  valid: boolean
  factoryId: string
  treeDigest?: string
  diagnostics: ReadonlyArray<{
    line?: number
    code: string
    file: string
    message: string
    hint?: string
    severity: "error" | "warning"
  }>
  stages: readonly string[]
  components: readonly string[]
}): Result<unknown> {
  if (!input.valid) {
    return err({
      code: "validation_failed",
      message: `Factory "${input.label}" failed validation with ${input.diagnostics.length} issue(s)`,
      errors: input.diagnostics.map((d) => ({
        line: d.line ?? 1,
        rule: d.code,
        message: `${d.file}: ${d.message}`,
        fix_hint: d.hint ?? "Fix the reported schema or cross-file issue.",
        severity: d.severity,
      })),
    })
  }
  return {
    ok: true,
    data: {
      valid: true,
      factoryId: input.factoryId,
      ...(input.treeDigest ? { treeDigest: input.treeDigest } : {}),
      diagnostics: input.diagnostics,
      stages: input.stages,
      components: input.components,
    },
    terminalText: [
      `valid: ${input.factoryId} (${input.stages.length} stages: ${input.stages.join(" -> ")})`,
      ...(input.components.length > 0 ? [`components: ${input.components.join(", ")}`] : []),
      ...(input.diagnostics.length > 0 ? ["warnings (they do not block):"] : []),
      ...input.diagnostics.flatMap(({ file, line, code, message, hint }) => [
        `  line ${line ?? 1} [${code}] ${file}: ${message}`,
        ...(hint ? [`    fix: ${hint}`] : []),
      ]),
    ].join("\n"),
  }
}

/** A relative target names a folder under the shell's directory first, then the checkout root. */
async function resolveFactoryTargetDir(ctx: Ctx, root: string, target: string): Promise<string> {
  const asDir = (path: string) => (basename(path) === "factory.yaml" ? dirname(path) : path)
  if (isAbsolute(target)) return asDir(target)
  const fromCwd = asDir(resolve(ctx.env.cwd(), target))
  if (await ctx.fs.exists(join(fromCwd, "factory.yaml"))) return fromCwd
  return asDir(resolve(root, target))
}

function relDirOf(root: string, dir: string): string {
  const rel = relative(root, dir)
  return rel === "" || rel.startsWith("..") || isAbsolute(rel) ? dir : rel.split(sep).join("/")
}

async function validateSingleFactoryTarget(
  ctx: Ctx,
  scope: { root: string; projectId: string; checkoutId: string },
  target: string,
): Promise<Result<unknown>> {
  const result = async (label: string, spec: FactorySpec, treeDigest?: string) => {
    const pages = await sharedPageProblems(ctx, scope.root, scope, spec)
    return toFactoryValidateResult({
      label,
      valid: spec.valid && pages.length === 0,
      factoryId: spec.id,
      ...(treeDigest ? { treeDigest } : {}),
      diagnostics: [...spec.diagnostics, ...pages],
      stages: spec.blueprint.stageOrder,
      components: Object.keys(spec.components).sort(byCode),
    })
  }
  const candidatePath = await resolveFactoryTargetDir(ctx, scope.root, target)
  if (await ctx.fs.exists(join(candidatePath, "factory.yaml"))) {
    const tree = await readTreeFilesSafe(ctx, candidatePath)
    const folderName = candidatePath.split(/[\\/]/).filter(Boolean).at(-1) ?? "factory"
    const isShippedStandard = isShippedStandardBlueprintPath(candidatePath, tree.files)
    const validated = await validateFactoryFiles({
      id: isShippedStandard ? STANDARD_FACTORY_ID : folderName,
      builtIn: isShippedStandard,
      relDir: isShippedStandard ? null : relDirOf(scope.root, candidatePath),
      rawFiles: tree.files,
      ctx,
      checkoutRoot: scope.root,
      scope: { projectId: scope.projectId, checkoutId: scope.checkoutId },
    })
    return result(folderName, validated.spec)
  }

  try {
    const loaded = await loadFactoryForCheckout(ctx, scope.root, {
      projectId: scope.projectId,
      checkoutId: scope.checkoutId,
      factoryId: target,
    })
    return await result(target, loaded.spec, loaded.treeDigest)
  } catch (cause) {
    return bad(cause instanceof Error ? cause.message : String(cause))
  }
}

async function handleValidate(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const target = positionalArgs(args, [])[0]
  if (target) return validateSingleFactoryTarget(ctx, scope, target)

  const discovered = await discoverFactoriesForCheckout(ctx, scope.root, scope.projectId)
  const results = []
  let allValid = true
  for (const entry of discovered.entries) {
    const loaded = await loadFactoryForCheckout(ctx, scope.root, {
      projectId: scope.projectId,
      checkoutId: scope.checkoutId,
      factoryId: entry.id,
    })
    if (!loaded.spec.valid) allValid = false
    results.push({
      id: entry.id,
      valid: loaded.spec.valid,
      components: Object.keys(loaded.spec.components).sort(byCode),
      diagnostics: loaded.spec.diagnostics,
    })
  }
  const pages = await sharedPageProblems(ctx, scope.root, scope)
  return allValid && pages.length === 0
    ? {
        ok: true,
        data: { valid: true, checked: results.length, factories: results },
        terminalText: formatTable(
          ["ID", "STATUS", "COMPONENTS"],
          results.map((r) => [
            r.id,
            r.valid ? "valid" : "invalid",
            r.components.length > 0 ? r.components.join(", ") : "-",
          ]),
        ),
      }
    : err({
        code: "validation_failed",
        message: allValid
          ? "One or more shared pages failed validation"
          : "One or more factories failed validation",
        errors: [...results.flatMap((r) => r.diagnostics), ...pages].map((d) => ({
          line: d.line ?? 1,
          rule: d.code,
          message: `${d.file}: ${d.message}`,
          fix_hint: d.hint ?? "Fix the reported issue.",
          severity: d.severity,
        })),
      })
}

async function handleInit(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const name = positionalArgs(args, ["--mode", "--template"])[0]?.replace(/^local\//, "")
  if (!name || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) {
    return bad("factory init requires a valid lowercase kebab-case <name>")
  }
  if (name === "ql" || name === "standard") {
    return bad(`Factory name "${name}" is reserved; choose another name.`)
  }
  if (
    args.includes("--extends") &&
    flagValue(args, "--mode") &&
    flagValue(args, "--mode") !== "overlay"
  )
    return bad("--extends makes a thin overlay; leave out --mode or use --mode overlay.")
  const modeRaw = flagValue(args, "--mode") ?? "overlay"
  if (modeRaw !== "overlay" && modeRaw !== "custom" && modeRaw !== "eject") {
    return bad(`--mode must be overlay, custom, or eject (got "${modeRaw}")`)
  }
  const templateRaw = (flagValue(args, "--template") ?? "standard") as BuiltinBlueprintName
  if (!BUILTIN_BLUEPRINT_NAMES.includes(templateRaw)) {
    return bad(`--template must be one of: ${BUILTIN_BLUEPRINT_NAMES.join(", ")}`)
  }
  const ref: FactoryRef = {
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
    factoryId: name,
  }
  const destination = `${FACTORIES_REPO_DIR}/${name}`
  if (!args.includes("--force") && (await ctx.fs.exists(join(scope.root, destination))))
    return bad(
      `Factory "${name}" already exists at ${destination}. Choose another name or pass --force to replace its files.`,
    )
  const draft = await scaffoldFactoryDraft(ctx, scope.root, {
    ref,
    mode: modeRaw,
    template: templateRaw,
  })
  const written = await writeDraftFiles(ctx, scope.root, draft)
  const loaded = await loadFactoryForCheckout(ctx, scope.root, ref)
  const visibility = await computeGitVisibility(ctx, scope.root, written)
  const gitNote =
    visibility.overall === "uncommitted" && !visibility.runtimeFilesStillIgnored
      ? "no .gitignore rule currently ignores .qualitylayer/ (files are visible to Git; add a rule if you want runtime state ignored)"
      : visibility.overall
  return {
    ok: true,
    data: {
      factoryId: name,
      mode: modeRaw,
      template: templateRaw,
      valid: loaded.spec.valid,
      files: written,
      gitVisibility: visibility,
    },
    terminalText: [
      `created: ${name} (${modeRaw}, valid: ${String(loaded.spec.valid)}, git: ${gitNote})`,
      ...written.map((f) => `  ${f}`),
    ].join("\n"),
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
    return bad(cause instanceof Error ? cause.message : String(cause))
  }
}

async function handleCopy(
  ctx: Ctx,
  args: string[],
  mode: "copy" | "eject",
): Promise<Result<unknown>> {
  const parsed = strictArgs(args, SUB_USAGES[mode] ?? "", {
    values: ["as"],
    switches: ["overwrite"],
  })
  if (!parsed.ok) return parsed
  const { words, values, on } = parsed.data
  const scope = await resolveScope(ctx)
  const sourceId = canonicalFactoryId(words[0] ?? STANDARD_FACTORY_ID)
  const base = sourceId.split("/").at(-1)
  const [standardName, suffix] =
    mode === "copy" ? ["my-standard", "copy"] : ["team-standard", "ejected"]
  const targetName =
    values.as ?? (sourceId === STANDARD_FACTORY_ID ? standardName : `${base}-${suffix}`)
  if (
    !/^[a-z0-9][a-z0-9-]{0,62}$/.test(targetName) ||
    targetName === "ql" ||
    targetName === "standard"
  ) {
    return bad(`Invalid target factory name "${targetName}"`)
  }
  const sourceRef: FactoryRef = {
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
    factoryId: sourceId,
  }
  const copy = await copyFactory(ctx, scope.root, sourceRef, targetName, mode, on("overwrite"))
  if (copy.collision)
    return bad(
      `Factory already exists at ${copy.target}. Choose a new --as name or confirm with --overwrite.`,
    )
  const written = copy.files
  const visibility = await computeGitVisibility(ctx, scope.root, written)
  const destination = `${FACTORIES_REPO_DIR}/${targetName}`
  return {
    ok: true,
    data: {
      sourceId,
      factoryId: targetName,
      destination,
      files: written,
      gitVisibility: visibility,
    },
    terminalText: `${mode === "copy" ? `copied ${sourceId} as` : "ejected"} runnable factory "${targetName}" to ${destination}/ (${written.length} files, git: ${visibility.overall})`,
  }
}

async function handleCheckIgnore(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const id = positionalArgs(args, [])[0]
  const apply = args.includes("--apply")

  const relPaths: string[] = []
  if (id && id !== STANDARD_FACTORY_ID) {
    const { spec, rawFiles } = await loadFactoryForCheckout(ctx, scope.root, {
      projectId: scope.projectId,
      checkoutId: scope.checkoutId,
      factoryId: id,
    })
    if (spec.relDir) {
      for (const file of Object.keys(rawFiles)) relPaths.push(`${spec.relDir}/${file}`)
      relPaths.push(...(await repositoryPagesOf(ctx, scope.root, spec)))
    }
  } else {
    const fTree = await readRepoFolder(ctx, scope.root, FACTORIES_REPO_DIR)
    for (const f of Object.keys(fTree.files)) relPaths.push(`${FACTORIES_REPO_DIR}/${f}`)
    const cTree = await readRepoFolder(ctx, scope.root, COMPONENTS_REPO_DIR)
    for (const f of Object.keys(cTree.files)) relPaths.push(`${COMPONENTS_REPO_DIR}/${f}`)
    const pTree = await readRepoFolder(ctx, scope.root, PAGES_REPO_DIR)
    for (const f of Object.keys(pTree.files)) relPaths.push(`${PAGES_REPO_DIR}/${f}`)
    if (relPaths.length === 0) {
      relPaths.push(`${FACTORIES_REPO_DIR}/example/factory.yaml`)
      relPaths.push(`${COMPONENTS_REPO_DIR}/example/component.yaml`)
    }
  }

  let applied = false
  if (apply) {
    await applyGitignoreVisibilityPatch(ctx, scope.root)
    applied = true
  }
  const gitVisibility = await computeGitVisibility(ctx, scope.root, relPaths)
  return ok({ applied, gitVisibility })
}

async function handleMigrate(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args.includes("--status")) {
    return ok(await readMigrationStatus(ctx.home))
  }
  if (args.includes("--rollback")) {
    const res = await rollbackLegacyConfig(ctx.home, ctx.clock.now())
    return res.status === "rolled-back" ? ok(res) : bad(res.error ?? "Rollback failed")
  }

  const configFile = join(ctx.home, "config.json")
  let rawBytes: Uint8Array | null = null
  try {
    rawBytes = await readFile(configFile)
  } catch {
    if (await ctx.fs.exists(configFile)) {
      rawBytes = Buffer.from(await ctx.fs.readFile(configFile), "utf8")
    }
  }

  if (args.includes("--dry-run")) {
    if (!rawBytes || rawBytes.byteLength === 0) {
      return ok({ dryRun: true, status: "skipped-empty", diffs: [] })
    }
    const parsed = JSON.parse(new TextDecoder("utf-8").decode(rawBytes)) as Record<string, unknown>
    const settled = settleConfig(DEFAULT_CONFIG, parsed)
    const migrated = migrateConfigPure(settled, DEFAULT_CONFIG, {
      sha256: sha256Text(rawBytes),
      at: new Date(ctx.clock.now()).toISOString(),
    })
    const diffs = verifyMigrationEquivalence(settled, migrated, DEFAULT_CONFIG)
    return ok({
      dryRun: true,
      valid: diffs.length === 0,
      diffs,
      overlay: migrated.overlay,
    })
  }

  const result = await migrateLegacyConfig({
    rawBytes,
    home: ctx.home,
    now: ctx.clock.now(),
  })
  return result.status === "conflict" ? bad(result.error ?? "Migration conflict") : ok(result)
}

type Sub = (ctx: Ctx, args: string[]) => Promise<Result<unknown>>

/** What a factory's files or folder refuse is this command's own reply. */
const refusing =
  (run: Sub): Sub =>
  (ctx, args) =>
    run(ctx, args).catch((cause) => bad(cause instanceof Error ? cause.message : String(cause)))

const SUBS = new Map<string, Sub>([
  ["list", handleList],
  ["show", handleShow],
  ["defaults", handleDefaults],
  ["default-for", handleDefaultFor],
  ["runs", handleRuns],
  ["validate", handleValidate],
  ["schema", (_ctx, args) => handleSchema(args)],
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
  ["check-ignore", refusing(handleCheckIgnore)],
  ["migrate", handleMigrate],
])

export async function factoryCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub = "", ...rest] = args
  const run = SUBS.get(sub)
  return run ? run(ctx, rest) : bad(`usage: qualitylayer factory ${[...SUBS.keys()].join(" | ")}`)
}
