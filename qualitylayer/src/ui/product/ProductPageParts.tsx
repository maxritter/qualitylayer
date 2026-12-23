import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CompassIcon,
  DownloadIcon,
  FileTextIcon,
  InfoIcon,
  PlusIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import type { PrdStory, ProductInitiative } from "../../core/product/schema.ts"
import type { StoryPatch } from "../../core/product/workspace-actions.ts"
import type { ProductWorkspaceResponse } from "../api-product.ts"
import { PageEmpty } from "../kit/PageHead.tsx"
import { linkedDesignFile } from "./linked-design.ts"
import { ProductBriefTab } from "./ProductBriefTab.tsx"
import type { ProductTabId } from "./ProductPage.tsx"
import { ProductPersonasTab } from "./ProductPersonasTab.tsx"
import { ProductPrdTab } from "./ProductPrdTab.tsx"
import type { ProductNotice } from "./useProductWorkspace.ts"

export function ProductSidebarFiles({
  data,
  onOpenDesign,
}: {
  data: ProductWorkspaceResponse | null
  onOpenDesign: (artifact: string) => void
}) {
  if (!data?.initialized) {
    return (
      <div className="p-4 text-xs text-muted-foreground">
        The product’s files appear here once it exists.
      </div>
    )
  }
  if (data.linkedSource)
    return (
      <div className="p-3" data-testid="product-sidebar-files">
        <p>{data.linkedSource.label}</p>
        <button
          type="button"
          className="q-btn sm"
          onClick={() => data.linkedSource && onOpenDesign(linkedDesignFile(data.linkedSource))}
        >
          Open design
        </button>
      </div>
    )
  const files = [
    ".qualitylayer/product/product.json",
    ".qualitylayer/product/principles.md",
    ".qualitylayer/product/prd.json",
    ".qualitylayer/product/agent/brief.md",
    ".qualitylayer/product/agent/principles.md",
    ".qualitylayer/product/agent/design-rules.md",
    ".qualitylayer/product/agent/personas.md",
  ]
  return (
    <div className="p-3 flex flex-col gap-3 text-xs" data-testid="product-sidebar-files">
      <div>
        <div className="font-semibold text-[12px] mb-1.5">Product workspace files</div>
        <ul className="m-0 p-0 list-none flex flex-col gap-1">
          {files.map((f) => (
            <li key={f} className="flex items-center gap-1.5 text-muted-foreground">
              <FileTextIcon className="size-3.5 shrink-0" aria-hidden="true" />
              <code className="truncate">{f}</code>
            </li>
          ))}
        </ul>
      </div>
      {data.product.defaultDesignArtifact ? (
        <div className="pt-2 border-t border-border">
          <div className="font-semibold text-[12px] mb-1.5">Linked design artifact</div>
          <button
            type="button"
            className="q-btn sm"
            onClick={() => onOpenDesign(data.product.defaultDesignArtifact as string)}
          >
            Open {data.product.defaultDesignArtifact}
          </button>
        </div>
      ) : null}
    </div>
  )
}

export function ProductEmptyState({
  projectName,
  onInit,
  onImport,
  onCompare,
}: {
  projectName: string
  onInit: () => void
  onCompare?: () => void
  onImport: (sourceDir: string) => Promise<void>
}) {
  const [showImport, setShowImport] = useState(false)
  const [importPath, setImportPath] = useState("")
  return (
    <PageEmpty
      testId="product-empty-state"
      icon={CompassIcon}
      title={`No product in ${projectName} yet`}
      text="A product keeps the brief, design and stories your agents plan from, next to the code."
    >
      <button
        type="button"
        className="q-btn primary"
        data-testid="product-init-btn"
        onClick={onInit}
      >
        <PlusIcon size={15} aria-hidden="true" />
        New product
      </button>
      <button
        type="button"
        className="q-btn"
        onClick={onCompare ?? (() => setShowImport((v) => !v))}
      >
        <DownloadIcon size={15} aria-hidden="true" />
        Import MakeKit folder
      </button>
      {showImport ? (
        <div className="flex items-center gap-2">
          <input
            aria-label="MakeKit folder path"
            placeholder="/path/to/makekit-project"
            className="ql-prod-textarea"
            value={importPath}
            onChange={(e) => setImportPath(e.target.value)}
          />
          <button
            type="button"
            className="q-btn primary sm"
            onClick={() => {
              const trimmed = importPath.trim()
              if (!trimmed) return
              void onImport(trimmed).then(() => {
                setShowImport(false)
                setImportPath("")
              })
            }}
          >
            Import
          </button>
        </div>
      ) : null}
    </PageEmpty>
  )
}

export function ProductTabBody({
  activeTab,
  focusStory,
  storyActions,
  saveStory,
  onFocusStory,
  onInitiativeEvidence,
  onStoryEvidence,
  onStoryPersona,
  onLinkDesign,
  data,
  agentView,
  busyStory,
  onSyncPrd,
  onChooseDesign,
  onOpenMakekit,
  onOpenBrief,
  onOpenDesign,
  onStartStory,
  onOpenTask,
  onSaveBrief,
  onAddDesignRule,
  onSyncAgent,
}: {
  activeTab: ProductTabId
  focusStory?: string
  storyActions?: (story: PrdStory) => ReactNode
  saveStory?: (id: string, patch: StoryPatch) => Promise<void>
  onFocusStory?: (id: string) => void
  onInitiativeEvidence?: (initiative: ProductInitiative) => void
  onStoryEvidence?: (id: string) => void
  onStoryPersona?: (id: string) => void
  onLinkDesign?: (story: PrdStory) => void
  data: Extract<ProductWorkspaceResponse, { initialized: true }>
  agentView: boolean
  busyStory: string | null
  onSyncPrd: () => void
  onChooseDesign: () => void
  onOpenMakekit?: () => void
  onOpenBrief: () => void
  onOpenDesign: (artifactName: string, section?: string, storyId?: string) => void
  onStartStory: (storyId: string) => void
  onOpenTask: (taskId: string) => void
  onSaveBrief: (brief: string, revision: string) => Promise<boolean>
  onAddDesignRule: (designRules: string) => void
  onSyncAgent: () => void
}) {
  if (activeTab === "prd") {
    return (
      <ProductPrdTab
        product={
          data.linkedSource
            ? { ...data.product, defaultDesignArtifact: linkedDesignFile(data.linkedSource) }
            : data.product
        }
        prd={data.prd}
        project={data.projectId}
        context={data.contextId ?? "local"}
        flows={data.flows}
        designLinks={data.designLinks}
        research={data.research}
        researchLinks={data.researchLinks}
        onStoryEvidence={onStoryEvidence}
        onStoryPersona={onStoryPersona}
        onLinkDesign={onLinkDesign}
        initiatives={data.initiatives}
        focusStory={focusStory}
        storyActions={storyActions}
        saveStory={saveStory}
        onFocusStory={onFocusStory}
        onInitiativeEvidence={onInitiativeEvidence}
        screenNames={data.screenNames}
        busyStory={busyStory}
        onSyncPrd={data.linkedSource || !data.product.defaultDesignArtifact ? undefined : onSyncPrd}
        onChooseDesign={onChooseDesign}
        onOpenMakekit={onOpenMakekit}
        onOpenDesign={onOpenDesign}
        onStartStory={onStartStory}
        onOpenTask={onOpenTask}
      />
    )
  }
  if (activeTab === "brief") {
    return (
      <ProductBriefTab
        revision={data.revision}
        product={data.product}
        principles={data.principles}
        agentView={agentView}
        agentDocs={data.agentDocs}
        onSaveBrief={data.linkedSource ? undefined : onSaveBrief}
        onAddDesignRule={data.linkedSource ? undefined : onAddDesignRule}
        onSyncAgent={data.linkedSource ? undefined : onSyncAgent}
      />
    )
  }
  return (
    <ProductPersonasTab
      personas={data.product.personas}
      focusPersona={focusStory}
      onEvidence={onStoryEvidence}
      agentView={agentView}
      agentPersonasText={data.agentDocs.personas}
      onOpenBrief={onOpenBrief}
    />
  )
}

export function ProductScrollBody({
  feedback,
  activeProjectId,
  activeTab,
  focusStory,
  storyActions,
  saveStory,
  onFocusStory,
  onInitiativeEvidence,
  onStoryEvidence,
  onStoryPersona,
  onLinkDesign,
  data,
  loading,
  error,
  notice,
  agentView,
  busyStory,
  onInit,
  onCompare,
  customTab,
  onImport,
  onSyncPrd,
  onChooseDesign,
  onOpenMakekit,
  onOpenBrief,
  onOpenDesign,
  onStartStory,
  onOpenTask,
  onSaveBrief,
  onAddDesignRule,
  onSyncAgent,
}: {
  feedback?: ReactNode
  activeProjectId: string
  activeTab: ProductTabId
  focusStory?: string
  storyActions?: (story: PrdStory) => ReactNode
  saveStory?: (id: string, patch: StoryPatch) => Promise<void>
  onFocusStory?: (id: string) => void
  onInitiativeEvidence?: (initiative: ProductInitiative) => void
  onStoryEvidence?: (id: string) => void
  onStoryPersona?: (id: string) => void
  onLinkDesign?: (story: PrdStory) => void
  data: ProductWorkspaceResponse | null
  loading: boolean
  error: string | null
  notice: ProductNotice | null
  agentView: boolean
  busyStory: string | null
  customTab?: ReactNode
  onCompare?: () => void
  onInit: () => void
  onImport: (sourceDir: string) => Promise<void>
  onSyncPrd: () => void
  onChooseDesign: () => void
  onOpenMakekit?: () => void
  onOpenBrief: () => void
  onOpenDesign: (artifactName: string, section?: string, storyId?: string) => void
  onStartStory: (storyId: string) => void
  onOpenTask: (taskId: string) => void
  onSaveBrief: (brief: string, revision: string) => Promise<boolean>
  onAddDesignRule: (designRules: string, revision: string) => void
  onSyncAgent: () => void
}) {
  const NoticeIcon = notice?.tone === "pass" ? CheckCircle2Icon : InfoIcon
  return (
    <div
      key={`${activeProjectId}:${activeTab}`}
      className="ql-prod-scroll"
      data-testid="product-scroll"
    >
      <div className="ql-prod-body">
        {feedback}
        {error ? (
          <div className="ql-prod-banner amber" role="alert" data-testid="product-error">
            <span className="ql-prod-banner-text">
              <AlertTriangleIcon
                className="size-4 shrink-0 ql-prod-banner-icon"
                aria-hidden="true"
              />
              <span className="ql-prod-banner-label">{error}</span>
            </span>
          </div>
        ) : null}
        {notice ? (
          <div
            className={`ql-prod-banner ${notice.tone}`}
            role="status"
            data-testid="product-notice"
          >
            <span className="ql-prod-banner-text">
              <NoticeIcon className="size-4 shrink-0 ql-prod-banner-icon" aria-hidden="true" />
              <span>{notice.text}</span>
            </span>
            {notice.details?.length ? (
              <ul className="ql-prod-banner-list">
                {notice.details.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {/* A product read again stays on the page: the tab keeps what the person typed there. */}
        {loading && !data ? (
          <p className="text-sm text-muted-foreground">Loading Product workspace…</p>
        ) : (
          (customTab ??
          (data && !data.initialized ? (
            <ProductEmptyState
              projectName={data.projectName}
              onInit={onInit}
              onImport={onImport}
              onCompare={onCompare}
            />
          ) : data?.initialized ? (
            <ProductTabBody
              activeTab={activeTab}
              focusStory={focusStory}
              storyActions={storyActions}
              saveStory={saveStory}
              onFocusStory={onFocusStory}
              onInitiativeEvidence={onInitiativeEvidence}
              onStoryEvidence={onStoryEvidence}
              onStoryPersona={onStoryPersona}
              onLinkDesign={onLinkDesign}
              data={data}
              agentView={agentView}
              busyStory={busyStory}
              onSyncPrd={onSyncPrd}
              onChooseDesign={onChooseDesign}
              onOpenMakekit={onOpenMakekit}
              onOpenBrief={onOpenBrief}
              onOpenDesign={onOpenDesign}
              onStartStory={onStartStory}
              onOpenTask={onOpenTask}
              onSaveBrief={onSaveBrief}
              onAddDesignRule={(rules) => onAddDesignRule(rules, data.revision)}
              onSyncAgent={onSyncAgent}
            />
          ) : null))
        )}
      </div>
    </div>
  )
}
