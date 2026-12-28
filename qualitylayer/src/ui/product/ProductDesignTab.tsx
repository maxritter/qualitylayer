import {
  ArrowUpRightIcon,
  ComponentIcon,
  FrameIcon,
  PanelsTopLeftIcon,
  PlayIcon,
  ShapesIcon,
  SplineIcon,
  SquareIcon,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import type { DesignModel, DesignScreen } from "../../core/design/schema.ts"
import type { ProductKnowledgeSource } from "../../core/product/knowledge.ts"
import type { ProductDesignClient } from "../api-product.ts"
import { DesignRenderer } from "../design/DesignRenderer.tsx"
import { FieldSelect } from "../kit/FieldSelect.tsx"
import { PageEmpty } from "../kit/PageHead.tsx"
import { errorText } from "./error-text.ts"
import { linkedDesignFile } from "./linked-design.ts"
import { ProductComponentKit } from "./ProductComponentKit.tsx"
import { matchesProductSearch, ProductLibraryRow, ProductSearch } from "./ProductLibraryParts.tsx"
import { useProjectDesigns } from "./use-project-designs.ts"
import "../design/design.css"
import "../design/project-components.css"
import "./product-kit.css"

const SECTIONS = [
  ["screens", "Screens", PanelsTopLeftIcon],
  ["components", "Design system", ComponentIcon],
] as const

type OpenScreen = (screen: string, state?: string, instance?: readonly string[]) => void

/** The linked source's design, else the product's own default artifact. */
function useDesignModel({
  project,
  artifact,
  source,
  client,
}: {
  project: string
  artifact?: string
  source?: ProductKnowledgeSource
  client: ProductDesignClient
}) {
  const [model, setModel] = useState<DesignModel>()
  const [error, setError] = useState("")
  const { identity, revision } = source ?? {}
  useEffect(() => {
    if (!artifact && !identity) return
    const request = new AbortController()
    setError("")
    const local = () => (artifact ? client.getDesign(project, artifact) : undefined)
    const load =
      identity && revision
        ? client.getLinkedDesign?.(project, identity, revision, request.signal)
        : local()
    void load
      ?.then((response) => {
        if (!request.signal.aborted) setModel(response.model)
      })
      .catch((cause) => {
        if (!request.signal.aborted) setError(errorText(cause))
      })
    return () => request.abort()
  }, [artifact, identity, revision, client, project])
  return { model, setModel, error }
}

/** The flow, search, screen and state picked; they stay while Design system is open. */
function useScreenChoice(model: DesignModel | undefined) {
  const [search, setSearch] = useState("")
  const [screenId, setScreen] = useState("")
  const [variant, setVariant] = useState<string>()
  const [flowId, setFlow] = useState("")
  const [play, setPlay] = useState(false)
  const flow = model?.flows[flowId]
  const screens = useMemo(
    () =>
      Object.values(model?.screens ?? {}).filter(
        (screen) =>
          !screen.master &&
          (!flow || flow.steps.some((step) => step.screenId === screen.id)) &&
          matchesProductSearch(search, screen.name, screen.id),
      ),
    [model, flow, search],
  )
  const show = (screen: string, state?: string) => {
    setScreen(screen)
    setVariant(state)
  }
  const showFlow = (flow: string) => {
    setFlow(flow)
    show("")
  }
  const active = model?.screens[screenId] ?? screens[0]
  return {
    ...{ search, setSearch, flowId, showFlow, screens, active, show },
    ...{ variant, setVariant, play, setPlay },
  }
}

function screenLocation(screen: string, state?: string, instance?: readonly string[]) {
  if (instance?.length) return `screen:${screen}:${state ?? ""}:${instance.join("/")}`
  return state ? `screen:${screen}:${state}` : `screen:${screen}`
}

export function ProductDesignTab({
  project,
  artifact,
  source,
  client,
  onOpen,
  onOpenArtifacts,
  onOpenSource,
  onUseDesign,
}: {
  project: string
  artifact?: string
  source?: ProductKnowledgeSource
  client: ProductDesignClient
  onOpen: (artifact: string, section?: string) => void
  onOpenArtifacts: () => void
  onOpenSource?: () => void
  onUseDesign?: (artifact: string, title: string) => void
}) {
  const { model, setModel, error } = useDesignModel({ project, artifact, source, client })
  const [tab, setTab] = useState<"screens" | "components">("screens")
  const choice = useScreenChoice(model)
  const openArtifact = source ? linkedDesignFile(source) : artifact
  const open: OpenScreen = (...screen) => {
    if (openArtifact) onOpen(openArtifact, screenLocation(...screen))
  }
  return (
    <section className="flex flex-col gap-3" aria-label="Product design">
      {error && <p role="alert">{error}</p>}
      {!openArtifact && (
        <NoDesign
          client={client}
          project={project}
          onUseDesign={onUseDesign}
          onOpenArtifacts={onOpenArtifacts}
        />
      )}
      {openArtifact && !error && !model && <p role="status">Loading design…</p>}
      {model && (
        <>
          <div className="ql-prod-sec-head ql-prod-design-head">
            <div className="ql-prod-tabs" role="tablist" aria-label="Design sections">
              {SECTIONS.map(([id, label, Icon]) => (
                <button
                  key={id}
                  className="ql-prod-tab"
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                >
                  <Icon size={14} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
            {openArtifact && (
              <button className="q-btn sm" type="button" onClick={() => onOpen(openArtifact)}>
                <ShapesIcon size={14} aria-hidden="true" />
                Open design artifact
              </button>
            )}
          </div>
          {tab === "components" ? (
            <ProductComponentKit
              model={model}
              project={project}
              artifact={artifact}
              client={client}
              onOpen={open}
              onLibrary={onOpenArtifacts}
              onSource={onOpenSource}
              onSavedModel={setModel}
            />
          ) : (
            <div className="ql-prod-kit">
              <ScreenList model={model} choice={choice} />
              {choice.active && (
                <ScreenDetail model={model} active={choice.active} choice={choice} open={open} />
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}

/** Without a design: the project's own to choose from, or where to make one. */
function NoDesign({
  client,
  project,
  onUseDesign,
  onOpenArtifacts,
}: {
  client: ProductDesignClient
  project: string
  onUseDesign?: (artifact: string, title: string) => void
  onOpenArtifacts: () => void
}) {
  const [error, setError] = useState("")
  const designs = useProjectDesigns(client, project, setError)
  if (error) return <p role="alert">{error}</p>
  if (client.listDesigns && !designs) return <p role="status">Loading designs…</p>
  if (designs?.length && onUseDesign)
    return (
      <div className="ql-prod-card">
        <p className="m-0 text-sm text-muted-foreground">
          This product has no design yet. Choose one, and its flows become the product’s stories.
        </p>
        <div className="ql-library-rows">
          {designs.map(({ name, title }) => (
            <ProductLibraryRow
              key={name}
              icon={<ShapesIcon size={17} />}
              name={title}
              detail={name !== title && <span className="ql-library-path">{name}</span>}
            >
              <button type="button" className="q-btn sm" onClick={() => onUseDesign(name, title)}>
                Use this design
              </button>
            </ProductLibraryRow>
          ))}
        </div>
      </div>
    )
  return (
    <PageEmpty
      icon={FrameIcon}
      title="No design yet"
      text="Ask your agent for one, or start it in Artifacts. It then shows up here to choose."
    >
      <button type="button" className="q-btn" onClick={onOpenArtifacts}>
        <ShapesIcon size={15} aria-hidden="true" />
        Open Artifacts
      </button>
    </PageEmpty>
  )
}

/** No flow picked; a picker option needs a value that is not empty. */
const ALL_FLOWS = "__all"

function ScreenList({
  model,
  choice,
}: {
  model: DesignModel
  choice: ReturnType<typeof useScreenChoice>
}) {
  const { search, setSearch, flowId, showFlow, screens, active, show } = choice
  const flows = Object.values(model.flows)
  return (
    <aside className="ql-prod-kit-list" aria-label="Screens">
      <ProductSearch label="Search screens" value={search} change={setSearch} />
      {flows.length > 1 && (
        <FieldSelect
          label="Flow"
          value={flowId || ALL_FLOWS}
          icon={<SplineIcon aria-hidden="true" />}
          options={[
            { value: ALL_FLOWS, label: "All flows" },
            ...flows.map(({ id, name }) => ({ value: id, label: name })),
          ]}
          onChange={(flow) => showFlow(flow === ALL_FLOWS ? "" : flow)}
        />
      )}
      {screens.map((screen) => (
        <button
          type="button"
          className="ql-prod-record-link"
          key={screen.id}
          aria-pressed={screen.id === active?.id}
          onClick={() => show(screen.id)}
        >
          {screen.name}
        </button>
      ))}
      {!screens.length && <p>No matching screens.</p>}
    </aside>
  )
}

function ScreenDetail({
  model,
  active,
  choice,
  open,
}: {
  model: DesignModel
  active: DesignScreen
  choice: ReturnType<typeof useScreenChoice>
  open: OpenScreen
}) {
  const { variant, setVariant, play, setPlay, show } = choice
  return (
    <div className="ql-prod-kit-detail">
      <div className="ql-prod-sec-head">
        <h2 className="ql-prod-sec-title">{active.name}</h2>
        <span className="ql-prod-setup-actions">
          <button
            type="button"
            className="q-btn sm"
            aria-pressed={play}
            onClick={() => setPlay(!play)}
          >
            {play ? (
              <SquareIcon size={13} aria-hidden="true" />
            ) : (
              <PlayIcon size={13} aria-hidden="true" />
            )}
            {play ? "Stop hotspots" : "Play hotspots"}
          </button>
          <button type="button" className="q-btn sm" onClick={() => open(active.id, variant)}>
            <ArrowUpRightIcon size={14} aria-hidden="true" />
            Open in Artifacts
          </button>
        </span>
      </div>
      {active.variants?.length ? (
        <label>
          State{" "}
          <select
            value={variant ?? ""}
            onChange={(event) => setVariant(event.target.value || undefined)}
          >
            <option value="">Default</option>
            {active.variants.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <DesignRenderer
        model={model}
        screen={active}
        activeVariantId={variant}
        playHotspots={play}
        onNavigate={(target) => show(target.screenId, target.variantId)}
      />
    </div>
  )
}
