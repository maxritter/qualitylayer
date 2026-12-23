import type { ReactNode } from "react"
import type { PrdStory, ProductInitiative } from "../../core/product/schema.ts"
import { ProductBoardActions } from "../board/bridge.tsx"
import { ProductDesignTab } from "./ProductDesignTab.tsx"
import { ProductMakekitTab } from "./ProductMakekitTab.tsx"
import { ProductScrollBody } from "./ProductPageParts.tsx"
import { ProductResearchTab } from "./ProductResearchTab.tsx"
import type { ProductPageState } from "./use-product-page.ts"

/** The tabs that draw themselves; undefined for the ones `ProductScrollBody` draws. */
function customTab(page: ProductPageState): ReactNode {
  const { ws, client, go, project, tab, product, source } = page
  if (tab === "makekit")
    return (
      <ProductMakekitTab
        key={project}
        client={client}
        project={project}
        onApplied={() => ws.reload(true)}
      />
    )
  if (product && tab === "design")
    return (
      <ProductDesignTab
        project={project}
        artifact={source ? undefined : page.defaultDesign}
        source={source}
        onOpenSource={page.makekitInstalled ? page.openMakekit : undefined}
        client={client}
        onOpen={page.openDesign}
        onOpenArtifacts={() => go({ view: "artifacts" })}
        onUseDesign={page.editable ? page.takeDesign : undefined}
      />
    )
  if (product && tab === "research")
    return (
      <ProductResearchTab
        key={page.record ?? ""}
        data={product}
        record={page.record}
        go={go}
        bridge={page.bridge}
        onImport={
          page.editable && page.makekit && client.compareMakekit
            ? () => page.setTab("makekit")
            : undefined
        }
        onLink={
          page.editable && client.linkResearch
            ? (id, storyId, link) =>
                void ws.runAction(async () => {
                  const input = { storyId, ifMatch: product.revision }
                  await client.linkResearch?.(project, id, link, input)
                  await ws.reload(true)
                })
            : undefined
        }
      />
    )
  return undefined
}

function firstEvidence(initiative: ProductInitiative) {
  const evidence = initiative.brief?.evidence
  return Array.isArray(evidence) && typeof evidence[0] === "string" ? evidence[0] : undefined
}

export function ProductPageBody({
  page,
  feedback,
  agentView,
  linkDesign,
}: {
  page: ProductPageState
  feedback?: ReactNode
  agentView: boolean
  linkDesign: (story: PrdStory) => void
}) {
  const { ws, client, go, project, product, editable, makekit, bridge, openRecord } = page
  return (
    <ProductScrollBody
      feedback={feedback}
      activeProjectId={project}
      activeTab={page.tab}
      customTab={customTab(page)}
      onCompare={
        editable && makekit && client.compareMakekit ? () => page.setTab("makekit") : undefined
      }
      onOpenBrief={() => page.setTab("brief")}
      onStoryEvidence={(ref) => openRecord("research", ref)}
      onStoryPersona={(id) => openRecord("personas", id)}
      onLinkDesign={client.listDesigns && client.linkStoryDesign ? linkDesign : undefined}
      focusStory={page.record}
      onFocusStory={bridge ? (id) => openRecord("prd", id) : undefined}
      storyActions={
        bridge
          ? (story) => (
              <ProductBoardActions
                project={project}
                contextId={product?.contextId}
                story={story}
                go={go}
              />
            )
          : undefined
      }
      saveStory={
        editable && client.editStory && product
          ? async (id, patch) => {
              await client.editStory?.(project, id, { ...patch, ifMatch: product.revision })
              await ws.reload(true)
            }
          : undefined
      }
      onInitiativeEvidence={(initiative) => openRecord("research", firstEvidence(initiative))}
      data={ws.data}
      loading={ws.loading}
      error={ws.error}
      notice={ws.notice}
      agentView={agentView}
      busyStory={ws.busyStory}
      onInit={() => void ws.handleInit()}
      onImport={ws.handleImportMakekit}
      onSyncPrd={() => void ws.handleSyncPrd()}
      onChooseDesign={() => page.setTab("design")}
      onOpenMakekit={makekit && page.source ? page.openMakekit : undefined}
      onOpenDesign={page.openDesign}
      onStartStory={(storyId) => void ws.handleStartStory(storyId)}
      onOpenTask={(taskId) => go({ view: "task", id: taskId, doc: null })}
      onSaveBrief={ws.handleSaveBrief}
      onAddDesignRule={(rules, rev) => void ws.handleAddDesignRule(rules, rev)}
      onSyncAgent={() => void ws.handleSyncAgent()}
    />
  )
}
