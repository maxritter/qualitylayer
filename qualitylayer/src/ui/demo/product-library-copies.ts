// The products of the demo's Product library: the one each project shows, and the copies a switch keeps.

import type { ProductChange, ProductLibraryStatus } from "../../core/product/library-types.ts"
import type { ProductWorkspaceResponse } from "../api-product.ts"
import { demoBoardProduct } from "./board-product.ts"

type Workspace = Extract<ProductWorkspaceResponse, { initialized: true }>
const base = demoBoardProduct("pay") as Workspace
export const sample = {
  ...base,
  product: { ...base.product, name: "Website checkout" },
  contextId: "checkout",
}
export const folder = "/MakeKit/Website checkout"

export const success = (data: object) => Response.json({ ok: true, ...data })
export const unavailable = () =>
  Response.json(
    { ok: false, error: { message: "Choose a sample product in the App Model." } },
    { status: 400 },
  )

/** An empty product of this name. */
const emptyProduct = (projectId: string, name: string): Workspace => ({
  ...base,
  projectId,
  contextId: "new",
  product: { ...base.product, name, brief: "" },
  prd: { ...base.prd, stories: [], epics: [] },
  research: [],
  initiatives: [],
})

function originOf(ws: Workspace) {
  if (ws === base) return "legacy"
  return ws.contextId === "checkout" ? "makekit" : "local"
}

const activeCopy = (ws: Workspace) => ({
  name: ws.product.name,
  identity: ws.contextId ?? "legacy",
  origin: originOf(ws),
  ...(ws.contextId === "checkout" ? { sourceDir: folder } : {}),
})

type Copies = {
  active: Map<string, Workspace>
  saved: Map<string, Workspace>
  history: Map<string, ProductLibraryStatus["copies"]>
  version: number
}

function statusOf(copies: Copies, id: string) {
  const ws = copies.active.get(id)
  return success({
    revision: String(copies.version),
    copies: copies.history.get(id) ?? [],
    active: ws ? activeCopy(ws) : null,
  })
}

/** The product a change leads to; undefined when it removes one, or names a copy that is not kept. */
function productAfter(
  copies: Copies,
  projectId: string,
  input: ProductChange,
): Workspace | undefined {
  if (input.action === "restore") return copies.saved.get(input.copyId)
  if (input.action === "switch") return { ...sample, projectId }
  return input.action === "new" ? emptyProduct(projectId, input.name) : undefined
}

function keepCopy(
  copies: Copies,
  projectId: string,
  previous: Workspace,
  reason: "Switched" | "Removed",
) {
  const id = String(copies.version)
  copies.saved.set(id, previous)
  copies.history.set(projectId, [
    { id, at: new Date().toISOString(), reason, name: previous.product.name },
    ...(copies.history.get(projectId) ?? []),
  ])
}

function changeProduct(copies: Copies, projectId: string, input: ProductChange) {
  const previous = copies.active.get(projectId)
  if (input.revision !== String(copies.version)) return unavailable()
  const next = productAfter(copies, projectId, input)
  if (!next && input.action !== "remove") return unavailable()
  copies.version += 1
  if (previous) keepCopy(copies, projectId, previous, next ? "Switched" : "Removed")
  if (next) copies.active.set(projectId, next)
  else copies.active.delete(projectId)
  return statusOf(copies, projectId)
}

export function createProductCopies() {
  const copies: Copies = {
    active: new Map([["pay", base]]),
    saved: new Map(),
    history: new Map(),
    version: 0,
  }
  return {
    shown: (id: string) => copies.active.get(id),
    status: (id: string) => statusOf(copies, id),
    change: (id: string, input: ProductChange) => changeProduct(copies, id, input),
  }
}
