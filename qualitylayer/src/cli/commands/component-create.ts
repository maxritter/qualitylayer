// `qualitylayer component init | eject`: a new component folder in this checkout, from a starter
// template or from a built-in component.
import {
  computeGitVisibility,
  scaffoldComponentDraft,
  validateComponentDraftFiles,
} from "../../core/factory/index.ts"
import type { Ctx, Result } from "../../ctx.ts"
import {
  COMPONENTS_REPO_DIR,
  type ComponentKind,
  type ComponentRef,
} from "../../factory-contracts.ts"
import { consentHintFor, normalizeComponentRefInput } from "./component-shared.ts"
import {
  bad,
  badCause,
  type CheckoutScope,
  flagValue,
  positionalArgs,
  resolveScope,
  writeDraftFilesTo,
} from "./factory-cli-shared.ts"

type NewComponent = { name: string; kind: ComponentKind; tier?: 1 | 2; from?: ComponentRef }

/** Scaffolds the component, checks it and writes its files. */
async function createComponent(ctx: Ctx, scope: CheckoutScope, wanted: NewComponent) {
  const draft = await scaffoldComponentDraft(ctx, scope.root, {
    scope: { projectId: scope.projectId, checkoutId: scope.checkoutId },
    ...wanted,
  })
  const validated = await validateComponentDraftFiles(draft)
  const dir = `${COMPONENTS_REPO_DIR}/${wanted.name}`
  const written = await writeDraftFilesTo(ctx, scope.root, dir, draft.files)
  const gitVisibility = await computeGitVisibility(ctx, scope.root, written)
  return { validated, written, gitVisibility }
}

/** What a created component says: where it is, what to replace in it and what consent it needs. */
function initReply(
  { name, kind: askedKind, from }: NewComponent,
  { validated, written, gitVisibility }: Awaited<ReturnType<typeof createComponent>>,
): Result<unknown> {
  const { descriptor } = validated
  const consentHint = descriptor
    ? consentHintFor(descriptor.trust, descriptor.capabilities)
    : undefined
  const kind = descriptor?.kind ?? askedKind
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
      ...(descriptor ? { trust: descriptor.trust } : {}),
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
}

export async function handleInit(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const rawName = positionalArgs(args, ["--kind", "--tier", "--from"])[0]
  const name = rawName?.startsWith("local/") ? rawName.slice("local/".length) : rawName
  if (!name || !/^[a-z][a-z0-9-]{0,31}$/.test(name)) {
    return bad("component init requires a valid lowercase kebab-case <name>")
  }
  const kind = (flagValue(args, "--kind") ?? "plan-block") as ComponentKind
  if (!["plan-block", "check", "review", "stage"].includes(kind)) {
    return bad("--kind must be plan-block, check, review, or stage")
  }
  const fromRaw = flagValue(args, "--from")
  const wanted: NewComponent = {
    kind,
    name,
    tier: flagValue(args, "--tier") === "2" ? 2 : 1,
    ...(fromRaw ? { from: normalizeComponentRefInput(scope.root, fromRaw) } : {}),
  }
  try {
    return initReply(wanted, await createComponent(ctx, scope, wanted))
  } catch (cause) {
    return badCause(cause)
  }
}

export async function handleEject(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const sourceRef = positionalArgs(args, ["--as"])[0] as ComponentRef | undefined
  if (!sourceRef?.startsWith("ql/")) {
    return bad("component eject requires a built-in ql/* reference (e.g. ql/plan/threat-matrix)")
  }
  const localName = flagValue(args, "--as") ?? sourceRef.split("/").at(-1) ?? "custom"
  try {
    const { validated, written, gitVisibility } = await createComponent(ctx, scope, {
      kind: "plan-block",
      name: localName,
      from: sourceRef,
    })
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
    return badCause(cause)
  }
}
