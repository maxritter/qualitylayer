// `qualitylayer component` CLI: list, schema, init, validate, preview, use, eject, sync, grants, revoke.
import { isAbsolute, join, relative, resolve } from "node:path"
import {
  applyGitignoreVisibilityPatch,
  computeGitVisibility,
  enrichComponentDescriptor,
  enrichComponentDescriptors,
  getSchemaText,
  listComponentsForCheckout,
  listSchemaNames,
  putFile,
  readRepoFolder,
  readTreeFilesSafe,
  renderFallbackMarkdown,
  resolveComponent,
  resolveSectionData,
  scaffoldComponentDraft,
  sha256Text,
  validateComponentDraftFiles,
  validateComponentTree,
  validateFactoryDraftPayload,
  useComponentInFactory as wireComponentInFactory,
} from "../../core/factory/index.ts"
import { checkoutIdOf } from "../../core/factory-runtime/paths.ts"
import { resolveRepo } from "../../core/paths.ts"
import { trimEndCharacters } from "../../core/text-boundaries.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import {
  COMPONENTS_REPO_DIR,
  type ComponentCapability,
  type ComponentDescriptor,
  type ComponentKind,
  type ComponentRef,
  type ComponentSectionView,
  type ComponentTrustState,
  FACTORIES_REPO_DIR,
} from "../../factory-contracts.ts"
import { GRANTS_USAGE, handleGrants, handleRevoke, REVOKE_USAGE } from "./component-grants.ts"

const bad = (message: string) => err({ code: "bad_args", message })

const SUB_USAGES: Readonly<Record<string, string>> = {
  list: "qualitylayer component list [--kind plan-block|check|review|stage|build-block|verify-block|skill|blueprint] [--json]",
  schema:
    "qualitylayer component schema [component|render|check-result|bridge|imports-lock|x-qualitylayer|local-state|standard-overlay | --list]",
  init: "qualitylayer component init <name> --kind <plan-block|check|review|stage> [--tier 1|2] [--from <ref>]",
  validate: "qualitylayer component validate [name|ref|path] [--json]",
  preview:
    "qualitylayer component preview <name|ref|path> [--data <file>] [--theme light|dark] [--json]",
  use: "qualitylayer component use <name|ref|path> --factory <id> [--as <id>] [--after <target> | --before <target>] [--with key=val]",
  eject: "qualitylayer component eject <ql-ref> [--as <local-name>]",
  sync: "qualitylayer component sync [--apply] [--json]",
  grants: GRANTS_USAGE,
  revoke: REVOKE_USAGE,
}

export function componentSubUsage(sub: string | undefined): string | null {
  return sub !== undefined && Object.hasOwn(SUB_USAGES, sub) ? (SUB_USAGES[sub] ?? null) : null
}

function flagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag)
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined
}

function flagValues(args: string[], flag: string): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const next = args[i + 1]
    if (args[i] === flag && next !== undefined) {
      out.push(next)
      i++
    }
  }
  return out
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

function parseWithPairs(raw: readonly string[]): Record<string, string | boolean | number> {
  const out: Record<string, string | boolean | number> = {}
  for (const entry of raw) {
    const eq = entry.indexOf("=")
    if (eq === -1) continue
    const key = entry.slice(0, eq).trim()
    const valRaw = entry.slice(eq + 1).trim()
    if (!key) continue
    if (valRaw === "true") out[key] = true
    else if (valRaw === "false") out[key] = false
    else if (/^-?\d+(?:\.\d+)?$/.test(valRaw)) out[key] = Number(valRaw)
    else out[key] = valRaw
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

function formatTable(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)))
  const formatRow = (cols: readonly string[]) =>
    cols
      .map((cell, i) => (i === cols.length - 1 ? cell : cell.padEnd(widths[i] ?? 0)))
      .join("  ")
      .trimEnd()
  return [formatRow(headers), ...rows.map(formatRow)].join("\n")
}

function formatComponentListTable(components: readonly ComponentDescriptor[]): string {
  if (components.length === 0) return "No components found."
  const rows = components.map((c) => [c.ref, c.kind, c.origin, c.trust, c.title])
  return formatTable(["REF", "KIND", "ORIGIN", "TRUST", "TITLE"], rows)
}

function consentHintFor(
  trust: ComponentTrustState,
  capabilities: readonly ComponentCapability[] = [],
): string | undefined {
  if (trust !== "needs-consent" && trust !== "drifted") return undefined
  const hasView = capabilities.includes("view")
  const hasCommands = capabilities.includes("commands")
  const subject =
    hasView && hasCommands
      ? "Tier 2 sandboxed view and executable check command"
      : hasView
        ? "Tier 2 sandboxed view"
        : hasCommands
          ? "Executable check command"
          : "Component"
  // Consent is given on the stage that runs it; Settings › Permissions only lists and revokes it.
  const where =
    "in the QualityLayer App: Factories › the factory that uses it › the stage that runs it › Allow on this computer"
  if (trust === "drifted") {
    return `${subject} changed since consent was granted. Allow it again ${where}.`
  }
  return `${subject} requires one-time human consent before execution. Allow it ${where} (or when prompted on first run).`
}

function normalizeComponentRefInput(checkoutRoot: string, raw: string): ComponentRef {
  const trimmed = raw.trim()
  if (trimmed.startsWith("ql/") || trimmed.startsWith("local/")) {
    return trimmed as ComponentRef
  }
  if (trimmed.includes("/") || trimmed.includes("\\")) {
    const abs = isAbsolute(trimmed) ? resolve(trimmed) : resolve(checkoutRoot, trimmed)
    const rel = relative(resolve(checkoutRoot), abs).replace(/\\/g, "/")
    const prefix = `${COMPONENTS_REPO_DIR}/`
    if (rel.startsWith(prefix)) {
      const rest = trimEndCharacters(rel.slice(prefix.length), "/")
      if (rest && !rest.includes("/")) return `local/${rest}` as ComponentRef
    }
    return trimmed as ComponentRef
  }
  return `local/${trimmed}` as ComponentRef
}

async function handleList(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const kindFilter = flagValue(args, "--kind")
  const raw = await listComponentsForCheckout(ctx, scope.root, {
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
  })
  const all = await enrichComponentDescriptors(ctx, scope.root, raw)
  const components = kindFilter ? all.filter((c) => c.kind === kindFilter) : all
  return {
    ok: true,
    data: {
      projectId: scope.projectId,
      checkoutId: scope.checkoutId,
      count: components.length,
      components,
    },
    terminalText: formatComponentListTable(components),
  }
}

async function handleSchema(args: string[]): Promise<Result<unknown>> {
  if (args.includes("--list")) {
    return ok({ schemas: listSchemaNames() })
  }
  const name = positionalArgs(args, [])[0] ?? "component"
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

async function handleInit(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const rawName = positionalArgs(args, ["--kind", "--tier", "--from"])[0]
  const name = rawName?.startsWith("local/") ? rawName.slice("local/".length) : rawName
  if (!name || !/^[a-z][a-z0-9-]{0,31}$/.test(name)) {
    return bad("component init requires a valid lowercase kebab-case <name>")
  }
  const kindRaw = (flagValue(args, "--kind") ?? "plan-block") as ComponentKind
  if (!["plan-block", "check", "review", "stage"].includes(kindRaw)) {
    return bad("--kind must be plan-block, check, review, or stage")
  }
  const tierRaw = flagValue(args, "--tier")
  const tier = tierRaw === "2" ? 2 : 1
  const fromRaw = flagValue(args, "--from")
  const from = fromRaw ? normalizeComponentRefInput(scope.root, fromRaw) : undefined

  try {
    const draft = await scaffoldComponentDraft(ctx, scope.root, {
      scope: { projectId: scope.projectId, checkoutId: scope.checkoutId },
      kind: kindRaw,
      name,
      tier,
      ...(from ? { from } : {}),
    })
    const validated = await validateComponentDraftFiles(draft)
    const written: string[] = []
    for (const file of draft.files) {
      const rel = `${COMPONENTS_REPO_DIR}/${name}/${file.relPath}`
      await putFile(ctx, scope.root, rel, file.content)
      written.push(rel)
    }
    const gitVisibility = await computeGitVisibility(ctx, scope.root, written)
    const consentHint = validated.descriptor
      ? consentHintFor(validated.descriptor.trust, validated.descriptor.capabilities)
      : undefined
    const kind = validated.descriptor?.kind ?? kindRaw
    const note =
      kind === "check" && !from
        ? `Starter template created: replace the stub output in ${COMPONENTS_REPO_DIR}/${name}/run.sh with real check logic emitting ql-check-result/v1 JSON.`
        : undefined
    return {
      ok: true,
      data: {
        ref: `local/${name}`,
        kind,
        valid: validated.valid,
        ...(validated.descriptor ? { trust: validated.descriptor.trust } : {}),
        ...(consentHint ? { consentHint } : {}),
        ...(note ? { note } : {}),
        diagnostics: validated.diagnostics,
        files: written,
        gitVisibility,
      },
      terminalText: [
        `created: local/${name} (${kind}, git: ${gitVisibility.overall})`,
        ...written.map((f) => `  ${f}`),
        ...(note ? [`note: ${note}`] : []),
        ...(consentHint ? [`consent: ${consentHint}`] : []),
      ].join("\n"),
    }
  } catch (cause) {
    return bad(cause instanceof Error ? cause.message : String(cause))
  }
}

function formatValidateSummary(descriptor: ComponentDescriptor, consentHint?: string): string {
  const lines = [
    `valid: ${descriptor.ref} (${descriptor.kind}, trust: ${descriptor.trust}, git: ${descriptor.gitShareState})`,
    ...(descriptor.usedBy.length > 0 ? [`usedBy: ${descriptor.usedBy.join(", ")}`] : []),
    ...(consentHint ? [`consent: ${consentHint}`] : []),
  ]
  return lines.join("\n")
}

function toComponentValidateResult(
  label: string,
  descriptor: ComponentDescriptor,
): Result<unknown> {
  const consentHint = consentHintFor(descriptor.trust, descriptor.capabilities)
  if (!descriptor.valid) {
    return err({
      code: "validation_failed",
      message: `Component "${label}" failed validation`,
      errors: descriptor.diagnostics.map((d) => ({
        line: d.line ?? 1,
        rule: d.code,
        message: `${d.file}: ${d.message}`,
        fix_hint: d.hint ?? "Fix the reported schema or sidecar issue.",
        severity: d.severity,
      })),
    })
  }
  return {
    ok: true,
    data: { valid: true, descriptor, ...(consentHint ? { consentHint } : {}) },
    terminalText: formatValidateSummary(descriptor, consentHint),
  }
}

async function validateSingleComponentTarget(
  ctx: Ctx,
  scope: { root: string; projectId: string; checkoutId: string },
  target: string,
): Promise<Result<unknown>> {
  const candidatePath = isAbsolute(target) ? target : resolve(scope.root, target)
  const relFromRoot = relative(resolve(scope.root), resolve(candidatePath)).replace(/\\/g, "/")
  const isRepoComponentDir =
    relFromRoot.startsWith(`${COMPONENTS_REPO_DIR}/`) &&
    !relFromRoot.slice(`${COMPONENTS_REPO_DIR}/`.length).includes("/")
  if (!isRepoComponentDir && (await ctx.fs.exists(join(candidatePath, "component.yaml")))) {
    const tree = await readTreeFilesSafe(ctx, candidatePath)
    const folderName = candidatePath.split(/[\\/]/).filter(Boolean).at(-1) ?? "component"
    const relDir =
      relFromRoot && !relFromRoot.startsWith("..") && !isAbsolute(relFromRoot)
        ? relFromRoot
        : target
    const parsed = validateComponentTree({
      ref: `local/${folderName}`,
      origin: "local",
      folderName,
      relDir,
      rawFiles: tree.files,
    })
    const descriptor = await enrichComponentDescriptor(
      ctx,
      scope.root,
      parsed.descriptor,
      tree.files,
    )
    return toComponentValidateResult(folderName, descriptor)
  }

  const ref = normalizeComponentRefInput(scope.root, target)
  const resolved = await resolveComponent(
    ctx,
    scope.root,
    { projectId: scope.projectId, checkoutId: scope.checkoutId },
    ref,
  )
  if (!resolved) return bad(`Component "${target}" not found`)
  const descriptor = await enrichComponentDescriptor(
    ctx,
    scope.root,
    resolved.descriptor,
    resolved.rawFiles,
  )
  return toComponentValidateResult(ref, descriptor)
}

async function handleValidate(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const target = positionalArgs(args, [])[0]
  if (target) return validateSingleComponentTarget(ctx, scope, target)

  const raw = await listComponentsForCheckout(ctx, scope.root, {
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
  })
  const all = await enrichComponentDescriptors(ctx, scope.root, raw)
  const locals = all.filter((c) => c.origin === "local")
  const invalid = locals.filter((c) => !c.valid)
  if (invalid.length > 0) {
    return err({
      code: "validation_failed",
      message: `${invalid.length} local component(s) failed validation`,
      errors: invalid
        .flatMap((c) => c.diagnostics)
        .map((d) => ({
          line: d.line ?? 1,
          rule: d.code,
          message: `${d.file}: ${d.message}`,
          fix_hint: d.hint ?? "Fix the reported component issue.",
          severity: d.severity,
        })),
    })
  }
  return {
    ok: true,
    data: { valid: true, checked: locals.length, components: locals },
    terminalText:
      locals.length === 0
        ? "No local components found under .qualitylayer/components/."
        : formatTable(
            ["REF", "KIND", "TRUST", "GIT", "USED BY"],
            locals.map((c) => [
              c.ref,
              c.kind,
              c.trust,
              c.gitShareState,
              c.usedBy.length > 0 ? c.usedBy.join(", ") : "-",
            ]),
          ),
  }
}

async function handlePreview(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const target = positionalArgs(args, ["--data", "--theme"])[0]
  if (!target) return bad("component preview requires <path|ref>")
  const dataPath = flagValue(args, "--data")
  const theme = flagValue(args, "--theme") === "dark" ? "dark" : "light"

  let parsed = null
  const candidatePath = isAbsolute(target) ? target : resolve(scope.root, target)
  if (await ctx.fs.exists(join(candidatePath, "component.yaml"))) {
    const tree = await readTreeFilesSafe(ctx, candidatePath)
    const folderName = candidatePath.split(/[\\/]/).filter(Boolean).at(-1) ?? "component"
    parsed = validateComponentTree({
      ref: `local/${folderName}`,
      origin: "local",
      folderName,
      relDir: target,
      rawFiles: tree.files,
    })
  } else {
    const ref = normalizeComponentRefInput(scope.root, target)
    parsed = await resolveComponent(
      ctx,
      scope.root,
      { projectId: scope.projectId, checkoutId: scope.checkoutId },
      ref,
    )
  }

  if (!parsed) return bad(`Component "${target}" not found`)

  let data: unknown = parsed.example
  if (dataPath) {
    const absData = isAbsolute(dataPath) ? dataPath : resolve(scope.root, dataPath)
    if (!(await ctx.fs.exists(absData))) return bad(`Data file not found: ${dataPath}`)
    try {
      data = JSON.parse(await ctx.fs.readFile(absData))
    } catch (cause) {
      return bad(
        `Invalid JSON in ${dataPath}: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
  }

  if (!parsed.renderSpec) {
    const fallback =
      parsed.rawFiles["prompt.md"]?.content ?? parsed.rawFiles["brief.md"]?.content ?? ""
    return ok({
      component: parsed.descriptor.ref,
      theme,
      render: null,
      data,
      fallbackMarkdown: fallback,
      diagnostics: parsed.descriptor.diagnostics,
    })
  }

  const resolvedData =
    data !== null
      ? {
          data,
          fallbackMarkdown: renderFallbackMarkdown(
            parsed.renderSpec.tier === 1 ? parsed.renderSpec.tree : parsed.renderSpec.fallback,
            data,
          ),
          diagnostics: [],
        }
      : resolveSectionData({
          render: parsed.renderSpec,
          source: parsed.descriptor.dataSource ?? "markdown",
          markdown: parsed.rawFiles["prompt.md"]?.content ?? "",
          file: null,
        })

  const view: ComponentSectionView = {
    component: parsed.descriptor.ref,
    componentDigest: parsed.descriptor.digest,
    title: parsed.descriptor.title,
    render: parsed.renderSpec,
    data: resolvedData.data,
    fallbackMarkdown: resolvedData.fallbackMarkdown,
    readOnly: true,
  }
  return {
    ok: true,
    data: {
      ...view,
      theme,
      diagnostics: [...parsed.descriptor.diagnostics, ...resolvedData.diagnostics],
    },
    terminalText: `# ${view.title} (${view.component})\n\n${view.fallbackMarkdown}`,
  }
}

async function handleUse(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const refRaw = positionalArgs(args, ["--factory", "--as", "--after", "--before", "--with"])[0]
  const factoryId = flagValue(args, "--factory")
  if (!refRaw || !factoryId) {
    return bad(
      "usage: qualitylayer component use <ref> --factory <id> [--as <id>] [--after <target>|--before <target>] [--with key=val]",
    )
  }
  const ref = normalizeComponentRefInput(scope.root, refRaw)
  const asId = flagValue(args, "--as")
  const after = flagValue(args, "--after")
  const before = flagValue(args, "--before")
  if (after && before) return bad("Specify only one of --after or --before")
  const withParams = parseWithPairs(flagValues(args, "--with"))

  try {
    const draft = await wireComponentInFactory(ctx, scope.root, {
      ref: { projectId: scope.projectId, checkoutId: scope.checkoutId, factoryId },
      component: ref,
      ...(asId ? { as: asId } : {}),
      ...(after ? { anchor: { side: "after", target: after } } : {}),
      ...(before ? { anchor: { side: "before", target: before } } : {}),
      ...(Object.keys(withParams).length > 0 ? { with: withParams } : {}),
    })
    const validated = await validateFactoryDraftPayload(ctx, scope.root, draft)
    if (!validated.valid) {
      return err({
        code: "validation_failed",
        message: `Wiring ${ref} into factory "${factoryId}" produced validation errors`,
        errors: validated.diagnostics.map((d) => ({
          line: d.line ?? 1,
          rule: d.code,
          message: `${d.file}: ${d.message}`,
          fix_hint: d.hint ?? "Adjust target anchor, id, or parameters.",
          severity: d.severity,
        })),
      })
    }
    const written: string[] = []
    for (const file of draft.files) {
      const rel = `${FACTORIES_REPO_DIR}/${factoryId}/${file.relPath}`
      await putFile(ctx, scope.root, rel, file.content)
      written.push(rel)
    }
    return ok({
      factoryId,
      component: ref,
      valid: true,
      files: written,
    })
  } catch (cause) {
    return bad(cause instanceof Error ? cause.message : String(cause))
  }
}

async function handleEject(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const sourceRef = positionalArgs(args, ["--as"])[0] as ComponentRef | undefined
  if (!sourceRef?.startsWith("ql/")) {
    return bad("component eject requires a built-in ql/* reference (e.g. ql/plan/threat-matrix)")
  }
  const localName = flagValue(args, "--as") ?? sourceRef.split("/").at(-1) ?? "custom"
  try {
    const draft = await scaffoldComponentDraft(ctx, scope.root, {
      scope: { projectId: scope.projectId, checkoutId: scope.checkoutId },
      kind: "plan-block",
      name: localName,
      from: sourceRef,
    })
    const validated = await validateComponentDraftFiles(draft)
    const written: string[] = []
    for (const file of draft.files) {
      const rel = `${COMPONENTS_REPO_DIR}/${localName}/${file.relPath}`
      await putFile(ctx, scope.root, rel, file.content)
      written.push(rel)
    }
    const gitVisibility = await computeGitVisibility(ctx, scope.root, written)
    const ejectedKind = validated.descriptor?.kind ?? "plan-block"
    const destination = `${COMPONENTS_REPO_DIR}/${localName}`
    const blueprintTemplate = sourceRef.startsWith("ql/blueprint/")
      ? sourceRef.slice("ql/blueprint/".length)
      : undefined
    const note =
      ejectedKind === "blueprint" || blueprintTemplate
        ? `Ejected as a reusable blueprint component under ${destination}/ (not a runnable factory). For a runnable factory listed by \`qualitylayer factory list\`, run \`qualitylayer factory init ${localName} --mode eject --template ${blueprintTemplate ?? "standard"}\` or \`qualitylayer factory eject\`.`
        : undefined
    return {
      ok: true,
      data: {
        from: sourceRef,
        ref: `local/${localName}`,
        kind: ejectedKind,
        destination,
        valid: validated.valid,
        ...(note ? { note } : {}),
        diagnostics: validated.diagnostics,
        files: written,
        gitVisibility,
      },
      terminalText: [
        `ejected ${sourceRef} -> local/${localName} (${ejectedKind}) at ${destination}/ (${written.length} files, git: ${gitVisibility.overall})`,
        ...(note ? [`note: ${note}`] : []),
      ].join("\n"),
    }
  } catch (cause) {
    return bad(cause instanceof Error ? cause.message : String(cause))
  }
}

async function handleSync(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const apply = args.includes("--apply")
  const all = await listComponentsForCheckout(ctx, scope.root, {
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
  })
  const locals = all.filter((c) => c.origin === "local")
  const relPaths: string[] = []
  for (const comp of locals) {
    if (!comp.relDir) continue
    const tree = await readRepoFolder(ctx, scope.root, comp.relDir)
    for (const f of Object.keys(tree.files)) relPaths.push(`${comp.relDir}/${f}`)
  }
  if (relPaths.length === 0) relPaths.push(`${COMPONENTS_REPO_DIR}/example/component.yaml`)
  if (apply) await applyGitignoreVisibilityPatch(ctx, scope.root)
  const gitVisibility = await computeGitVisibility(ctx, scope.root, relPaths)
  const invalid = locals.filter((c) => !c.valid)
  return ok({
    applied: apply,
    localCount: locals.length,
    validCount: locals.length - invalid.length,
    invalidRefs: invalid.map((c) => c.ref),
    gitVisibility,
  })
}

const SUBS = new Map<string, (ctx: Ctx, args: string[]) => Promise<Result<unknown>>>([
  ["list", handleList],
  ["schema", (_ctx, args) => handleSchema(args)],
  ["init", handleInit],
  ["validate", handleValidate],
  ["preview", handlePreview],
  ["use", handleUse],
  ["eject", handleEject],
  ["sync", handleSync],
  ["grants", handleGrants],
  ["revoke", handleRevoke],
])

export async function componentCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub = "", ...rest] = args
  const run = SUBS.get(sub)
  return run ? run(ctx, rest) : bad(`usage: qualitylayer component ${[...SUBS.keys()].join(" | ")}`)
}
