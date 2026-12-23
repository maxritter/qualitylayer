import { type RefObject, useRef } from "react"
import { DESIGN_ENTRY, lastingDoc } from "../../core/artifact/format.ts"
import {
  defaultProductDesignClient,
  type ProductDesignClient,
  type ProductWorkspaceResponse,
} from "../api-product.ts"
import { useMakekitAvailability } from "../makekit-availability.ts"
import { noteProductDesignOrigin } from "./design-origin.ts"
import { linkedDesignAddress, linkedDesignFile } from "./linked-design.ts"
import type { ProductPageProps, ProductTabId } from "./ProductPage.tsx"
import { useProductWorkspace } from "./useProductWorkspace.ts"

type OpenProduct = Extract<ProductWorkspaceResponse, { initialized: true }>
export type ProductPageState = ReturnType<typeof useProductPage>

async function openInMakekitOrDesign(opts: {
  activeProjectId: string
  client: ProductDesignClient
  defaultDesignArtifact?: string
  openDesign: (artifactName: string) => void
  setNotice: (msg: string) => void
  setError: (msg: string) => void
}) {
  if (!opts.activeProjectId) return
  if (opts.client.openInMakekit) {
    const res = await opts.client.openInMakekit(opts.activeProjectId)
    if (res.opened) {
      opts.setNotice("Opened project in MakeKit.")
      return
    }
    if (opts.defaultDesignArtifact) {
      opts.openDesign(opts.defaultDesignArtifact)
      return
    }
    opts.setError(res.reason ?? "MakeKit could not be opened.")
    return
  }
  if (opts.defaultDesignArtifact) {
    opts.openDesign(opts.defaultDesignArtifact)
  }
}

type Landing = { project: string; tab: ProductTabId } | undefined

/**
 * The tab a product opens on: its map, or its brief while it has no stories. Decided once, so the
 * page stays where the person is when the first stories arrive.
 */
function landingTab(landing: RefObject<Landing>, project: string, product: OpenProduct | null) {
  if (landing.current?.project !== project) landing.current = undefined
  if (!landing.current && product) {
    const empty = !product.linkedSource && product.prd.stories.length === 0
    landing.current = { project, tab: empty ? "brief" : "prd" }
  }
  return landing.current?.tab ?? "prd"
}

/** The open product and tab, what may be edited, and where the page's links lead. */
export function useProductPage({
  projects,
  routeProject,
  routeTab,
  routeRecord,
  go,
  client,
  initialData,
}: ProductPageProps & { client: ProductDesignClient }) {
  const makekitInstalled = useMakekitAvailability()
  const project = routeProject ?? ""
  const landing = useRef<Landing>(undefined)
  const ws = useProductWorkspace({ projects, activeProjectId: project, client, initialData })
  const product = ws.data?.initialized ? ws.data : null
  const source = product?.linkedSource
  const defaultDesign = product?.product.defaultDesignArtifact
  const tab = routeTab ?? landingTab(landing, project, product)

  const setTab = (next: ProductTabId) => {
    // What an action said belongs to the tab it ran on.
    ws.clearNotice()
    go({ view: "product", ...(project ? { project } : {}), tab: next })
  }
  const openRecord = (next: ProductTabId, record?: string) =>
    go({ view: "product", project, tab: next, record })
  const openDesign = (artifactName: string, section?: string, storyId?: string) => {
    noteProductDesignOrigin(project, artifactName, section, {
      view: "product",
      project,
      tab,
      record: storyId ?? routeRecord,
    })
    go({
      view: "artifact",
      project,
      file: linkedDesignAddress(artifactName)
        ? artifactName
        : lastingDoc(artifactName, DESIGN_ENTRY),
      at: section,
    })
  }
  const openMakekit = () =>
    void ws.runAction(() =>
      openInMakekitOrDesign({
        activeProjectId: project,
        client,
        defaultDesignArtifact: source ? linkedDesignFile(source) : defaultDesign,
        openDesign,
        setNotice: ws.setNotice,
        setError: ws.setError,
      }),
    )
  /** Links the design; a product without stories takes them from its flows. */
  const takeDesign = (artifact: string, title: string) =>
    void ws.runAction(async () => {
      const ifMatch = product?.revision
      await client.updateProductDoc(project, { defaultDesignArtifact: artifact, ifMatch })
      if (!product?.prd.stories.length) await client.syncPrd(project)
      ws.setNotice(`This product now uses ${title}.`)
      await ws.reload()
    })
  return {
    ...{ ws, client, go, project, tab, record: routeRecord },
    ...{ product, source, defaultDesign, editable: !source },
    /** False only once MakeKit is known to be missing. */
    makekit: makekitInstalled !== false,
    makekitInstalled: makekitInstalled === true,
    /** Board links need the App's own data. */
    bridge: client === defaultProductDesignClient && !initialData,
    ...{ setTab, openRecord, openDesign, openMakekit, takeDesign },
  }
}
