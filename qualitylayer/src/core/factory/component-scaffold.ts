// A new repo-local component: generated from its kind's starter files, or a copy of a built-in one.
import { join } from "node:path"
import type { Document } from "yaml"
import type { Ctx } from "../../ctx.ts"
import {
  COMPONENTS_REPO_DIR,
  type ComponentDraftPayload,
  type ComponentKind,
  type ComponentRef,
  type ComponentScope,
} from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import {
  scaffoldCheckComponent,
  scaffoldReviewComponent,
  scaffoldStageComponent,
} from "./component-starters.ts"
import { readRepoFolder } from "./components/digest.ts"
import type { ParsedComponent } from "./components/manifest.ts"
import { resolveComponent } from "./components/resolve.ts"
import {
  type StarterFile,
  scaffoldTier1PlanBlock,
  scaffoldTier2PlanBlock,
} from "./plan-block-starter.ts"
import { titleCase } from "./title-case.ts"
import { editYamlPreservingCst } from "./yaml-cst.ts"

/** Editable defaults for what a built-in component of this kind leaves to its native engine. */
const EJECTED_DEFAULTS: Readonly<
  Record<string, { missing: string; fields: Readonly<Record<string, unknown>> }>
> = {
  "plan-block": {
    missing: "render",
    fields: {
      data: { source: "markdown" },
      render: { tier: 1, tree: [{ as: "text", from: "/text" }] },
    },
  },
  check: {
    missing: "check",
    fields: {
      check: {
        run: "sh {component}/run.sh {worktree}",
        timeout: "60s",
        onSlice: false,
        result: { format: "ql-check-result/v1" },
      },
    },
  },
  review: {
    missing: "review",
    fields: { review: { mode: "agent", point: "change", isolation: "auto" } },
  },
}

function detachFromEngine(doc: Document, name: string, kind: string): void {
  doc.set("name", name)
  doc.delete("engine")
  // Replace built-in native-engine stub with concrete editable defaults when ejected.
  const defaults = EJECTED_DEFAULTS[kind]
  if (!defaults || doc.has(defaults.missing)) return
  for (const [key, value] of Object.entries(defaults.fields)) doc.set(key, value)
}

function ejectComponentFiles(source: ParsedComponent, name: string): StarterFile[] {
  const { kind } = source.descriptor
  const files = Object.entries(source.rawFiles).map(([relPath, { content }]) => ({
    relPath,
    content:
      relPath === "component.yaml"
        ? editYamlPreservingCst(content, (doc) => detachFromEngine(doc, name, kind))
        : content,
  }))
  if (kind === "check" && !source.rawFiles["run.sh"]) {
    files.push({
      relPath: "run.sh",
      content: `#!/bin/sh\nset -eu\necho '{"format":"ql-check-result/v1","status":"passed","summary":"Custom check passed.","durationMs":10,"findings":[]}'\n`,
    })
  }
  return files.sort((a, b) => byCode(a.relPath, b.relPath))
}

function starterFiles(kind: ComponentKind, name: string, tier: 1 | 2): StarterFile[] {
  const title = titleCase(name)
  switch (kind) {
    case "plan-block":
      return tier === 2 ? scaffoldTier2PlanBlock(name, title) : scaffoldTier1PlanBlock(name, title)
    case "check":
      return scaffoldCheckComponent(name, title)
    case "review":
      return scaffoldReviewComponent(name, title)
    default:
      return scaffoldStageComponent(name, title, tier)
  }
}

/** Scaffolds a new repo-local component (or ejects a built-in `ql/*` component via `from`). */
export async function scaffoldComponentDraft(
  ctx: Ctx,
  checkoutRoot: string,
  input: {
    scope: ComponentScope
    kind: ComponentKind
    name: string
    tier?: 1 | 2
    from?: ComponentRef
  },
): Promise<ComponentDraftPayload> {
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(input.name)) {
    throw new Error(`Invalid component name "${input.name}": use lowercase kebab-case (1-32 chars)`)
  }
  const relDir = `${COMPONENTS_REPO_DIR}/${input.name}`
  const existingTree = (await ctx.fs.exists(join(checkoutRoot, relDir)))
    ? await readRepoFolder(ctx, checkoutRoot, relDir)
    : null

  let files: StarterFile[]
  if (input.from) {
    const source = await resolveComponent(ctx, checkoutRoot, input.scope, input.from)
    if (!source) throw new Error(`Source component "${input.from}" not found`)
    files = ejectComponentFiles(source, input.name)
  } else {
    files = starterFiles(input.kind, input.name, input.tier ?? 1)
  }

  return {
    scope: input.scope,
    name: input.name,
    baseTreeDigest: existingTree?.treeDigest ?? null,
    files: files.map(({ relPath, content }) => ({
      relPath,
      expectedDigest: existingTree?.files[relPath]?.sha256 ?? null,
      content,
    })),
  }
}
