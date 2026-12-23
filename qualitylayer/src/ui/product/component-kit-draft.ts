import { useEffect, useState } from "react"
import { insertProjectComponent } from "../../core/design/project-components.ts"
import type {
  DesignComponent,
  DesignModel,
  DesignOp,
  DesignScreen,
  ScreenNode,
} from "../../core/design/schema.ts"
import type { DesignInspectResponse, ProductDesignClient } from "../api-product.ts"
import { errorText } from "./error-text.ts"

export type KitDraft = {
  draft: DesignInspectResponse
  artifact: string
  screenId: string
  node: ScreenNode
  definitions: DesignComponent[]
}

export type KitInsert = {
  selected: DesignComponent
  dependencies: DesignComponent[]
  variant: string
  state: string
  props: Record<string, unknown>
}

export type KitContext = {
  model: DesignModel
  project: string
  artifact?: string
  client: ProductDesignClient
  onSavedModel?: (model: DesignModel) => void
}

const definitionText = (definition: DesignComponent) =>
  JSON.stringify(definition, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value,
  )

export function withInstance(root: ScreenNode, node: ScreenNode): ScreenNode {
  if (root.kind === "stack" || root.kind === "row" || root.kind === "grid")
    return { ...root, children: [...(root.children ?? []), node] }
  return { id: `wrap_${node.id}`, kind: "stack", children: [root, node] }
}

function missingDefinition(model: DesignModel, definition: DesignComponent) {
  const existing = model.components[definition.id]
  if (!existing) return true
  if (definitionText(existing) !== definitionText(definition))
    throw new Error(
      `${definition.name} has a different definition in the selected design. Choose another destination or align the definitions in the source kit.`,
    )
  return false
}

export async function buildDraft(
  client: ProductDesignClient,
  project: string,
  targetName: string,
  screenId: string,
  insert: KitInsert,
): Promise<KitDraft> {
  const target = await client.getDesign(project, targetName)
  const screen = target.model.screens[screenId]
  if (!screen || screen.locked || screen.master)
    throw new Error("Choose an editable screen in the destination design.")
  const definitions = [insert.selected, ...insert.dependencies].filter((definition) =>
    missingDefinition(target.model, definition),
  )
  const components = {
    ...target.model.components,
    ...Object.fromEntries(definitions.map((definition) => [definition.id, definition])),
  }
  const node = insertProjectComponent(
    { ...target.model, components },
    insert.selected.id,
    `ins_${crypto.randomUUID().replaceAll("-", "")}`,
    { variant: insert.variant, state: insert.state, props: insert.props },
  )
  if (!node) throw new Error("This component cannot be inserted.")
  return { draft: target, artifact: targetName, screenId, node, definitions }
}

export function draftChange(draft: KitDraft, original: DesignScreen, radius: number | undefined) {
  const ops: DesignOp[] = [
    ...draft.definitions.map((component): DesignOp => ({ op: "addComponent", component })),
    {
      op: "updateScreen",
      id: original.id,
      patch: { root: withInstance(original.root, draft.node) },
    },
  ]
  const inverse: DesignOp[] = [
    { op: "updateScreen", id: original.id, patch: { root: original.root } },
    ...draft.definitions.map(({ id }): DesignOp => ({ op: "deleteComponent", id })),
  ]
  if (radius !== undefined) {
    ops.push({ op: "setTokens", tokens: { radius } })
    inverse.push({ op: "setTokens", tokens: draft.draft.model.tokens, replace: true })
  }
  return { ops, inverse }
}

export function useTargetModel(
  { model, project, artifact, client }: KitContext,
  targetName: string,
  setError: (error: string) => void,
) {
  const [targetModel, setTargetModel] = useState<DesignModel>()
  useEffect(() => {
    if (!targetName) return
    let current = true
    if (targetName === artifact) {
      setTargetModel(model)
      return
    }
    void client
      .getDesign(project, targetName)
      .then((response) => {
        if (current) setTargetModel(response.model)
      })
      .catch((cause) => {
        if (current) setError(errorText(cause))
      })
    return () => {
      current = false
    }
  }, [artifact, client, model, project, targetName, setError])
  return [targetModel, setTargetModel] as const
}

export function editableScreens(model: DesignModel | undefined) {
  return Object.values(model?.screens ?? {}).filter((screen) => !screen.master && !screen.locked)
}

export function radiusChanged(
  radius: number | undefined,
  draft: KitDraft | undefined,
  targetModel: DesignModel | undefined,
) {
  const current = draft?.draft.model.tokens.radius ?? targetModel?.tokens.radius ?? 8
  return radius !== undefined && radius !== current
}

export const saveNotice = (restyled: boolean) =>
  restyled
    ? "Saved the instance and updated the corner radius across the destination design."
    : "Saved component instance."

export const undoNotice = (ops: DesignOp[]) =>
  ops.some((op) => op.op === "setTokens")
    ? "Restored the original corner radius and removed the instance."
    : "Undid component change."

export function useRunner() {
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await action()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, run }
}
