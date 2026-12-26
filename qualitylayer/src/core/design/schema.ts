// Pure, browser-safe Design Artifact schemas and ID path-safety; `validate-model.ts` checks references.
// Compatible with MakeKit v1 JSON (tokens.json, fixtures.json, components/, flows/, screens/).

export const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

export function isSafeId(id: unknown): id is string {
  return typeof id === "string" && SAFE_ID_RE.test(id)
}

/** How much of a design the viewer shows: a wireframe, its structure, or everything as drawn. */
export type ArtifactFidelity = "low" | "medium" | "high"

export type DesignTokens = {
  font?: Record<string, number>
  greys?: Record<string, string>
  radius?: number
  spacing?: number
}

export type DesignFixtures = Record<string, unknown>

export type ComponentPropDef = {
  type: "string" | "boolean" | "number" | "enum" | "array" | "object"
  default?: unknown
  values?: string[]
}

export type CustomDrawing = {
  svg: string
  looks?: Record<string, string>
  width?: number
  spec?: string
}

export type DesignComponent = {
  id: string
  name: string
  shadcn: string
  locked?: boolean
  props: Record<string, ComponentPropDef>
  slots?: string[]
  variants?: string[]
  states?: string[]
  body?: ScreenNode
  drawing?: CustomDrawing
}

export type ScreenPartLink = {
  screenId: string
  variantId?: string
}

export type ScreenNode = {
  id: string
  kind?: "stack" | "row" | "grid"
  gap?: number
  columns?: number
  componentId?: string
  variant?: string
  state?: string
  slot?: string
  props?: Record<string, unknown>
  layout?: Record<string, unknown>
  goesTo?: ScreenPartLink
  partLinks?: Record<string, ScreenPartLink>
  slots?: Record<string, ScreenNode[]>
  children?: ScreenNode[]
}

/** Return all child ScreenNodes of a node across both `children` and named `slots`. */
export function childNodesOf(node: ScreenNode): ScreenNode[] {
  const out: ScreenNode[] = []
  if (node.children) out.push(...node.children)
  if (node.slots) {
    for (const list of Object.values(node.slots)) {
      if (Array.isArray(list)) out.push(...list)
    }
  }
  return out
}

export type ScreenHotspot = {
  id: string
  x: number
  y: number
  w: number
  h: number
  label?: string
  goesTo?: ScreenPartLink
}

export type ScreenVariant = {
  id: string
  name: string
  root?: ScreenNode
  notes?: string
}

export type DesignScreen = {
  id: string
  name: string
  master?: boolean
  masterId?: string
  variantOf?: string
  overrides?: Record<string, Record<string, unknown>>
  locked?: boolean
  root: ScreenNode
  variants?: ScreenVariant[]
  hotspots?: ScreenHotspot[]
}

export type FlowStep = {
  id: string
  screenId: string
  label?: string
}

export type FlowKind = "master" | "error" | "edge" | "alternative" | "validation"

export type DesignFlow = {
  id: string
  name: string
  type: FlowKind
  status?: "draft" | "confirmed"
  locked?: boolean
  parentFlowId?: string
  branchFrom?: string
  steps: FlowStep[]
}

export type DesignModel = {
  tokens: DesignTokens
  fixtures: DesignFixtures
  components: Record<string, DesignComponent>
  flows: Record<string, DesignFlow>
  screens: Record<string, DesignScreen>
}

export type DesignOp =
  | { op: "addScreen"; screen: DesignScreen }
  | { op: "updateScreen"; id: string; patch: Partial<Omit<DesignScreen, "id">> }
  | { op: "deleteScreen"; id: string }
  | { op: "setMaster"; screenId: string; masterId: string | null }
  | { op: "addFlow"; flow: DesignFlow }
  | { op: "updateFlow"; id: string; patch: Partial<Omit<DesignFlow, "id">> }
  | { op: "deleteFlow"; id: string }
  | { op: "addComponent"; component: DesignComponent }
  | { op: "updateComponent"; id: string; patch: Partial<Omit<DesignComponent, "id">> }
  | { op: "deleteComponent"; id: string }
  | { op: "addVariant"; screenId: string; variant: ScreenVariant }
  | { op: "setHotspot"; screenId: string; hotspot: ScreenHotspot }
  | { op: "setTokens"; tokens: DesignTokens; replace?: boolean }

export type ValidationIssue = { path: string; message: string }
